/** Sends one paid chat, worth a fraction of a cent, through our API with the provider's own SDK. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { InferenceClient } from '@nearai/inference-sdk/node'
import { AiProxy } from '../../src/ai/proxy.ts'
import { CreditIssuer, generateIssuerKeys } from '../../src/credits/issuer.ts'
import { SessionStore } from '../../src/credits/sessions.ts'
import { openDatabase } from '../../src/db.ts'
import { createApi, type ApiServices } from '../../src/http/api.ts'
import { openSession } from '../support/credits.ts'

const apiKey = process.env.AI_API_KEY
const MODEL = 'Qwen/Qwen3.8-27B'

test('an encrypted chat is answered, charged and signed by the enclave', { skip: !apiKey && 'AI_API_KEY is not set' }, async (t) => {
  const issuer = new CreditIssuer(await generateIssuerKeys())
  const sessions = new SessionStore(openDatabase(':memory:'), issuer)
  const bearer = await openSession(sessions, issuer, 10)

  const ai = new AiProxy({ sessions, baseUrl: 'https://cloud-api.near.ai/v1', apiKey, markupPercent: 20, maxOutputTokens: 4_096 })
  const api = createApi({ sessions, ai } as unknown as ApiServices, {
    requestsPerMinute: 60,
    allowedOrigin: 'https://app.example',
    clientOf: () => 'test',
  })
  const server = serve({ fetch: api.fetch, port: 0, hostname: '127.0.0.1' })
  t.after(() => server.close())
  await once(server, 'listening')

  const client = new InferenceClient({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/ai/v1`,
    e2ee: true,
    headers: { Authorization: `Bearer ${bearer}` },
    // The TLS certificate belongs to our server, not to the provider.
    gatewayVerification: { includeSpkiFingerprint: false },
  })
  const stream = await client.chat.completions.create({
    model: MODEL,
    stream: true,
    max_tokens: 300,
    messages: [{ role: 'user', content: 'Reply with exactly: INK OK' }],
  })
  let id = ''
  let answer = ''
  for await (const chunk of stream) {
    id = chunk.id
    answer += chunk.choices[0]?.delta?.content ?? ''
  }

  assert.match(answer, /INK OK/)
  const charged = 100_000 - sessions.balance(bearer)
  assert.ok(charged > 0 && charged < 10_000, `charged ${charged}`)
  assert.equal((await client.verifyResponse(id)).signatureKind, 'provider_tee')
})
