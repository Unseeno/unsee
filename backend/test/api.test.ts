import assert from 'node:assert/strict'
import { before, beforeEach, describe, test } from 'node:test'
import { BaseError, TimeoutError, zeroAddress } from 'viem'
import { JobStore } from '../src/agent/jobs.ts'
import { MindStore } from '../src/agent/mind-store.ts'
import { createBearer } from '../src/client/credits.ts'
import { CreditIssuer, generateIssuerKeys } from '../src/credits/issuer.ts'
import { SessionStore } from '../src/credits/sessions.ts'
import { openDatabase } from '../src/db.ts'
import { createApi, type ApiServices } from '../src/http/api.ts'
import { DealStore } from '../src/otc/deals.ts'
import { issueCredits, openSession } from './support/credits.ts'

const HOUR = 3_600
const DAY = 24 * HOUR

let issuer: CreditIssuer
let services: ApiServices
let api: ReturnType<typeof createApi>
let client: string

before(async () => {
  issuer = new CreditIssuer(await generateIssuerKeys())
})

beforeEach(() => {
  const db = openDatabase(':memory:')
  client = 'client-1'
  services = {
    publicConfig: { chainId: 57073 },
    sessions: new SessionStore(db, issuer),
    jobs: new JobStore(db),
    minds: new MindStore(db),
    deals: new DealStore(db),
    prices: { agentCreditsPerDay: 2, agentAiCreditsPerDay: 5, otcDealCredits: 3 },
  } as unknown as ApiServices
  api = createApi(services, { requestsPerMinute: 30, allowedOrigin: 'https://app.example', clientOf: () => client })
})

describe('HTTP API', () => {
  test('redeems credits into the session the client names, so a lost reply loses nothing', async () => {
    const bearer = createBearer()
    const tokens = await issueCredits(issuer, 5)
    assert.deepEqual(await post('/sessions', { tokens }, bearer), { status: 200, body: { balanceMicros: 50_000 } })
    assert.equal((await post('/sessions', { tokens }, bearer)).body.error.code, 'CREDIT_ALREADY_SPENT')
    assert.deepEqual(await get('/sessions', bearer), { status: 200, body: { balanceMicros: 50_000 } })
  })

  test('refuses session names that could be guessed', async () => {
    const tokens = await issueCredits(issuer, 1)
    for (const weak of ['secret', 'a'.repeat(42), `${'a'.repeat(42)}!`]) {
      assert.equal((await post('/sessions', { tokens }, weak)).status, 401)
    }
  })

  test('an agent is prepaid per day and can be stopped by its id', async () => {
    const bearer = await session(10)
    const { status, body } = await post('/agent/jobs', { isPledged: true, sealedRule: '0xabcd', days: 3 }, bearer)
    assert.equal(status, 200)
    assert.equal(services.sessions.balance(bearer), 40_000)
    const [job] = services.jobs.active()
    // The exact second would tell when the agent was created.
    assert.equal(job!.expiresAt % HOUR, 0)
    const extraSeconds = job!.expiresAt - Date.now() / 1000 - 3 * DAY
    assert.ok(extraSeconds > -5 && extraSeconds <= HOUR)

    assert.deepEqual((await get(`/agent/jobs/${body.id}`)).body, { status: 'active' })
    await call('DELETE', `/agent/jobs/${body.id}`)
    assert.deepEqual((await get(`/agent/jobs/${body.id}`)).body, { status: 'stopped' })
  })

  test('says that Ink is slow when the chain does not answer, instead of a vague failure', async () => {
    const poolKey = { currency0: zeroAddress, currency1: `0x${'11'.repeat(20)}`, fee: 3_000, tickSpacing: 60, hooks: zeroAddress }
    const slowChain = new TimeoutError({ body: {}, url: 'https://rpc.example/secret-key' })
    services.checkToken = async () => {
      throw new BaseError('The simulation failed', { cause: slowChain })
    }
    const { status, body } = await post('/tokens/check', { poolKey })
    assert.equal(status, 503)
    assert.deepEqual(body.error, { code: 'CHAIN_SLOW', message: 'Ink took too long to answer. Try again in a moment.' })
  })

  test('an agent that thinks costs its own price and shows its diary', async () => {
    const bearer = await session(10)
    const { body } = await post('/agent/jobs', { isPledged: true, sealedRule: '0xabcd', days: 1, thinks: true }, bearer)
    assert.equal(services.sessions.balance(bearer), 50_000)
    assert.equal(services.jobs.active()[0]!.thinks, true)

    services.minds.write(body.id, '0x0a')
    services.minds.write(body.id, '0x0b')
    assert.deepEqual((await get(`/agent/jobs/${body.id}/diary?after=1`)).body, { pages: [{ sequence: 2, ciphertext: '0x0b' }] })
    assert.equal((await get('/agent/jobs/nobody/diary')).status, 404)
  })

  test('sells no thinking agents while there is no AI', async () => {
    services.prices.agentAiCreditsPerDay = undefined
    const bearer = await session(10)
    const { status, body } = await post('/agent/jobs', { isPledged: true, sealedRule: '0xabcd', days: 1, thinks: true }, bearer)
    assert.equal(status, 503)
    assert.equal(body.error.code, 'AI_NOT_CONFIGURED')
    assert.equal(services.sessions.balance(bearer), 100_000)
  })

  test('an agent that could not be stored costs nothing', async (context) => {
    context.mock.method(console, 'error', () => {})
    services.jobs.add = () => {
      throw new Error('disk full')
    }
    const bearer = await session(10)
    assert.equal((await post('/agent/jobs', { isPledged: true, sealedRule: '0xabcd', days: 3 }, bearer)).status, 500)
    assert.equal(services.sessions.balance(bearer), 100_000)
  })

  test('tells clients the prices', async () => {
    assert.deepEqual((await get('/config')).body, { chainId: 57073, agentCreditsPerDay: 2, agentAiCreditsPerDay: 5, otcDealCredits: 3 })
  })

  test('credits are neither sold nor given to holders before the token launch', async () => {
    const responses = [
      await post('/credits/quote', { payToken: zeroAddress, blinded: [{ denomination: 1, blindedMessage: '0xaa' }] }),
      await post('/holders/status', { account: zeroAddress }),
    ]
    assert.deepEqual(responses.map(({ status, body }) => [status, body.error.code]), Array(2).fill([503, 'NOT_LAUNCHED']))
  })

  test('a page from before conditions were signed is told to reload, and pays nothing', async () => {
    const bearer = await session(10)
    const { status, body } = await post('/agent/jobs', { sealedRule: '0xabcd', days: 3 }, bearer)
    assert.deepEqual([status, body.error.code], [400, 'OUTDATED_PAGE'])
    assert.equal(services.sessions.balance(bearer), 100_000)
  })

  test('an agent is not created without enough credits', async () => {
    const { status, body } = await post('/agent/jobs', { isPledged: true, sealedRule: '0xabcd', days: 3 }, await session(5))
    assert.equal(status, 402)
    assert.equal(body.error.code, 'INSUFFICIENT_CREDITS')
    assert.equal(services.jobs.active().length, 0)
  })

  test('creating an OTC deal costs credits, reading and answering it does not', async () => {
    const bearer = await session(3)
    const expiresAt = Math.floor(Date.now() / 1000) + DAY
    const { body } = await post('/otc/deals', { ciphertext: '0xaa', expiresAt }, bearer)
    assert.equal(services.sessions.balance(bearer), 0)
    assert.deepEqual((await get(`/otc/deals/${body.id}`)).body, { ciphertext: '0xaa' })
    assert.equal((await post(`/otc/deals/${body.id}/messages`, { ciphertext: '0xbb' })).status, 200)
    assert.deepEqual((await get(`/otc/deals/${body.id}/messages?after=0`)).body, { messages: [{ sequence: 1, ciphertext: '0xbb' }] })
    assert.equal((await post('/otc/deals', { ciphertext: '0xaa', expiresAt }, bearer)).status, 402)
  })

  test('a refused OTC deal costs nothing', async () => {
    const bearer = await session(3)
    const { body } = await post('/otc/deals', { ciphertext: '0xaa', expiresAt: 1 }, bearer)
    assert.equal(body.error.code, 'INVALID_EXPIRY')
    assert.equal(services.sessions.balance(bearer), 30_000)
  })

  test('rejects malformed input without details about the server', async () => {
    const invalid: [string, unknown][] = [
      ['/sessions', { tokens: [] }],
      ['/sessions', { tokens: [{ denomination: 7, message: '0x', signature: '0x' }] }],
      ['/agent/jobs', { sealedRule: 'nope', days: 1 }],
      ['/agent/jobs', { sealedRule: '0xaa', days: 31 }],
      ['/credits/quote', { payToken: zeroAddress, blinded: [] }],
      ['/credits/claim', { blinded: [] }],
      ['/holders/status', { account: '0x12' }],
    ]
    for (const [path, body] of invalid) {
      const response = await post(path, body, createBearer())
      assert.deepEqual([path, response.status, response.body.error.code], [path, 400, 'INVALID_REQUEST'])
    }
    const notJson = await api.request('/sessions', {
      method: 'POST',
      headers: { authorization: `Bearer ${createBearer()}` },
      body: '{',
    })
    assert.equal(notJson.status, 400)
  })

  test('answers in the same form to an oversized request and an unknown path', async () => {
    const oversized = await post('/sessions', { tokens: 'x'.repeat(1024 * 1024) }, createBearer())
    assert.deepEqual([oversized.status, oversized.body.error.code], [413, 'TOO_LARGE'])
    const unknown = await get('/nothing-here')
    assert.deepEqual([unknown.status, unknown.body.error.code], [404, 'NOT_FOUND'])
  })

  test('hides unexpected errors from the caller, and private details from the log', async (context) => {
    const log = context.mock.method(console, 'error', () => {})
    services.jobs.status = () => {
      throw new TypeError('secret path C:/keys')
    }
    const { status, body } = await get('/agent/jobs/secret-id')
    assert.equal(status, 500)
    assert.deepEqual(body, { error: { code: 'INTERNAL', message: 'Something went wrong' } })
    assert.deepEqual(log.mock.calls.map((call) => call.arguments), [['Unexpected TypeError in /agent']])
  })

  test('passes evidence paths on without decoding them', async () => {
    const requested: unknown[] = []
    const evidence = async (...request: unknown[]) => (requested.push(request), new Response('{}'))
    services.ai = { evidence } as unknown as ApiServices['ai']
    const bearer = createBearer()
    await get('/ai/v1/model/z-ai%2Fglm')
    await get('/ai/v1/signature/chat-1?model=z-ai%2Fglm', bearer)
    assert.deepEqual(requested, [['model/z-ai%2Fglm', undefined], ['signature/chat-1?model=z-ai%2Fglm', bearer]])
  })

  test('requires a bearer where a session is needed', async () => {
    const responses = [
      await get('/sessions'),
      await post('/sessions', { tokens: [] }),
      await post('/ai/v1/chat/completions', {}),
      await post('/agent/jobs', { sealedRule: '0xaa', days: 1 }),
      await post('/otc/deals', { ciphertext: '0xaa', expiresAt: 1 }),
    ]
    assert.deepEqual(responses.map((response) => response.status), [401, 401, 401, 401, 401])
  })

  test('limits requests per client', async () => {
    for (let i = 0; i < 30; i++) assert.equal((await get('/config')).status, 200)
    assert.equal((await get('/config')).status, 429)
    client = 'client-2'
    assert.equal((await get('/config')).status, 200)
  })

  test('expensive requests use up the limit faster', async () => {
    const statuses = []
    for (let i = 0; i < 7; i++) statuses.push((await post('/tokens/check', {})).status)
    assert.deepEqual(statuses, [...Array(6).fill(400), 429])
  })

  test('only the configured site may read responses in a browser', async () => {
    const allowed = await api.request('/config', { headers: { origin: 'https://app.example' } })
    const other = await api.request('/config', { headers: { origin: 'https://evil.example' } })
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://app.example')
    assert.notEqual(other.headers.get('access-control-allow-origin'), 'https://evil.example')
  })
})

async function call(method: string, path: string, body?: unknown, bearer?: string) {
  const response = await api.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(bearer && { authorization: `Bearer ${bearer}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
  return { status: response.status, body: await response.json() }
}

const get = (path: string, bearer?: string) => call('GET', path, undefined, bearer)
const post = (path: string, body: unknown, bearer?: string) => call('POST', path, body, bearer)

const session = (credits: number) => openSession(services.sessions, issuer, credits)
