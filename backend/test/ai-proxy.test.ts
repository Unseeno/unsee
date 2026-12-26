import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, test } from 'node:test'
import { AiProxy } from '../src/ai/proxy.ts'
import { createBearer } from '../src/client/credits.ts'
import { CreditIssuer, generateIssuerKeys } from '../src/credits/issuer.ts'
import { SessionStore } from '../src/credits/sessions.ts'
import { openDatabase } from '../src/db.ts'
import { openSession } from './support/credits.ts'

const MODEL = 'test/private-model'
const envelope = { model: MODEL, stream: true, encrypted_request: 'ab'.repeat(500) } as const
const event = (data: object | string) => `data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`
const REPLY =
  event({ encrypted_event: 'aa' }) +
  event({ encrypted_end: 'bb', usage: { prompt_tokens: 100, completion_tokens: 200 } }) +
  event('[DONE]')

let issuer: CreditIssuer
let upstream: Server
let respond: (response: ServerResponse) => void
let requests: { headers: IncomingMessage['headers']; body: string }[]
let sessions: SessionStore
let proxy: AiProxy
let bearer: string

before(async () => {
  issuer = new CreditIssuer(await generateIssuerKeys())
  upstream = createServer(async (request, response) => {
    if (request.url === '/model/list') return void response.end(JSON.stringify(modelList))
    let body = ''
    for await (const chunk of request) body += chunk
    requests.push({ headers: request.headers, body })
    respond(response)
  }).listen(0, '127.0.0.1')
  await once(upstream, 'listening')
})

beforeEach(async () => {
  requests = []
  respond = (response) => void response.end(REPLY)
  sessions = new SessionStore(openDatabase(':memory:'), issuer)
  bearer = await openSession(sessions, issuer, 10)
  proxy = createProxy()
})

after(() => {
  upstream.closeAllConnections()
  upstream.close()
})

describe('AI proxy', () => {
  test('streams the reply unchanged and charges the reported usage plus markup', async () => {
    const reply = await proxy.chat(bearer, envelope, new Headers())
    assert.equal(await new Response(reply.body).text(), REPLY)
    // 100 tokens at $1/M plus 200 tokens at $10/M is 2,100 micro-dollars, plus 20%.
    assert.equal(sessions.balance(bearer), 100_000 - 2_520)
  })

  test('forwards the ciphertext and encryption headers, and nothing about the user', async () => {
    const headers = new Headers({
      'x-client-pub-key': 'client',
      'x-model-pub-key': 'model',
      'x-forwarded-for': '203.0.113.7',
      'user-agent': 'Secret Browser',
      cookie: 'a=b',
      authorization: `Bearer ${bearer}`,
    })
    await drain(await proxy.chat(bearer, envelope, headers))
    const [request] = requests
    assert.deepEqual(JSON.parse(request!.body), envelope)
    assert.equal(request!.headers['x-client-pub-key'], 'client')
    assert.equal(request!.headers['x-model-pub-key'], 'model')
    assert.equal(request!.headers.authorization, 'Bearer provider-key')
    const sent = JSON.stringify(request!.headers)
    for (const secret of ['203.0.113.7', 'Secret Browser', 'a=b', bearer]) assert.ok(!sent.includes(secret))
  })

  test('refuses readable prompts before they leave the server', async () => {
    const readable = { model: MODEL, stream: true, messages: [{ role: 'user', content: 'hi' }] }
    for (const body of [readable, { ...envelope, messages: [] }, { ...envelope, stream: false }]) {
      await assert.rejects(proxy.chat(bearer, body, new Headers()), { code: 'NOT_ENCRYPTED' })
    }
    assert.equal(requests.length, 0)
  })

  test('refuses models that cannot prove they run in an enclave', async () => {
    for (const model of ['test/public-model', 'unknown']) {
      await assert.rejects(proxy.chat(bearer, { ...envelope, model }, new Headers()), { code: 'UNKNOWN_MODEL' })
    }
  })

  test('does not call the provider without enough credits', async () => {
    const poor = await openSession(sessions, issuer, 1)
    await assert.rejects(proxy.chat(poor, envelope, new Headers()), { code: 'INSUFFICIENT_CREDITS' })
    assert.equal(requests.length, 0)
    assert.equal(sessions.balance(poor), 10_000)
  })

  test('refunds everything when the provider fails', async () => {
    respond = (response) => void response.writeHead(500).end()
    await assert.rejects(proxy.chat(bearer, envelope, new Headers()), { code: 'AI_UNAVAILABLE' })
    assert.equal(sessions.balance(bearer), 100_000)
  })

  test('says when the model is busy, and charges nothing', async () => {
    respond = (response) => void response.writeHead(429).end()
    await assert.rejects(proxy.chat(bearer, envelope, new Headers()), { code: 'AI_BUSY', status: 503 })
    assert.equal(sessions.balance(bearer), 100_000)
  })

  test('refunds everything when the provider cannot be reached', async () => {
    respond = (response) => void response.destroy()
    await assert.rejects(proxy.chat(bearer, envelope, new Headers()), { code: 'AI_UNAVAILABLE' })
    assert.equal(sessions.balance(bearer), 100_000)
  })

  test('a user who leaves early pays for what was streamed and the provider is told to stop', async () => {
    let providerStopped: Promise<unknown> | undefined
    respond = (response) => {
      providerStopped = once(response, 'close')
      response.write(event({ encrypted_event: 'aa' }))
    }
    const reply = await proxy.chat(bearer, envelope, new Headers())
    const reader = reply.body.getReader()
    await reader.read()
    await reader.cancel()
    await providerStopped
    const paid = 100_000 - sessions.balance(bearer)
    assert.ok(paid > 0 && paid < 1_000, `paid ${paid}`)
  })

  test('estimates from the size when the provider packs a long reply into one event without usage', async () => {
    respond = (response) => void response.end(event({ encrypted_event: 'ab'.repeat(2_000) }) + event('[DONE]'))
    await drain(await proxy.chat(bearer, envelope, new Headers()))
    // The 2,700 characters above a normal event hold about 340 tokens at $12/M.
    const paid = 100_000 - sessions.balance(bearer)
    assert.ok(paid > 4_000 && paid < 5_500, `paid ${paid}`)
  })

  test('credits held by an unfinished chat survive a restart', async () => {
    respond = (response) => void response.write(event({ encrypted_event: 'aa' }))
    const reader = (await proxy.chat(bearer, envelope, new Headers())).body.getReader()
    await reader.read()
    assert.ok(sessions.balance(bearer) < 100_000)
    sessions.releaseHolds()
    assert.equal(sessions.balance(bearer), 100_000)
    await reader.cancel()
  })

  test('cuts off a reply that outgrows the amount held', async () => {
    respond = (response) => void response.end(event({ encrypted_event: 'aa' }).repeat(5_000))
    const reply = await proxy.chat(bearer, envelope, new Headers())
    await assert.rejects(new Response(reply.body).text())
    assert.ok(sessions.balance(bearer) >= 0)
    assert.ok(sessions.balance(bearer) < 100_000)
  })

  test('fetches public enclave evidence for anyone, without the provider key', async () => {
    respond = (response) => void response.end('evidence')
    for (const path of [`attestation/report?model=${MODEL}&nonce=ab12`, 'model/test%2Fprivate-model']) {
      assert.equal(await (await proxy.evidence(path, undefined)).text(), 'evidence')
    }
    assert.deepEqual(requests.map((request) => request.headers.authorization), [undefined, undefined])
  })

  test('fetches chat signatures with the provider key, for sessions only', async () => {
    respond = (response) => void response.end('signature')
    const path = `signature/chat-1?model=${MODEL}`
    for (const stranger of [undefined, createBearer()]) {
      await assert.rejects(proxy.evidence(path, stranger), { code: 'UNKNOWN_SESSION' })
    }
    assert.equal(await (await proxy.evidence(path, bearer)).text(), 'signature')
    assert.deepEqual(requests.map((request) => request.headers.authorization), ['Bearer provider-key'])
  })

  test('opens no other provider path', async () => {
    for (const path of ['model/%2e%2e%2Fusers', 'model/..', 'model/a/b', 'users/me', 'signature/../users', 'attestation/report/../../users', 'signature/a/b']) {
      await assert.rejects(proxy.evidence(path, bearer), { code: 'UNKNOWN_EVIDENCE' })
    }
    assert.equal(requests.length, 0)
  })

  test('is unavailable until a provider key is configured', async () => {
    await assert.rejects(createProxy({ apiKey: undefined }).chat(bearer, envelope, new Headers()), { code: 'AI_NOT_CONFIGURED' })
  })
})

const price = (amount: number) => ({ amount, scale: 9, currency: 'USD' })
const modelList = {
  models: [
    { modelId: MODEL, inputCostPerToken: price(1_000), outputCostPerToken: price(10_000), metadata: { verifiable: true } },
    { modelId: 'test/public-model', inputCostPerToken: price(1), outputCostPerToken: price(1), metadata: { verifiable: false } },
  ],
}

function createProxy(changes: { apiKey?: string | undefined } = {}) {
  const { port } = upstream.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${port}`
  return new AiProxy({ sessions, baseUrl, apiKey: 'provider-key', markupPercent: 20, maxOutputTokens: 1_000, ...changes })
}

async function drain(reply: { body: ReadableStream<Uint8Array> }) {
  await new Response(reply.body).arrayBuffer()
}
