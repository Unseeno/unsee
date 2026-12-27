import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { Address } from 'viem'
import type { z } from 'zod'
import type { JobStore } from '../agent/jobs.ts'
import type { MindStore } from '../agent/mind-store.ts'
import { ISSUER_CHAIN_HEADERS, type AttestationRelay } from '../ai/attestation-relay.ts'
import type { AiProxy } from '../ai/proxy.ts'
import type { PoolKey } from '../chain/pools.ts'
import type { TokenCheck } from '../chain/token-check.ts'
import type { HolderRewards } from '../credits/holder-rewards.ts'
import type { CreditPayments } from '../credits/payments.ts'
import { MICROS_PER_CREDIT, sessionRequired, type SessionStore } from '../credits/sessions.ts'
import { AppError } from '../errors.ts'
import type { DealStore } from '../otc/deals.ts'
import { answerError } from './answer-error.ts'
import { limitRequests, type ClientOf } from './rate-limit.ts'
import * as schemas from './schemas.ts'

const MAX_BODY_BYTES = 1024 * 1024
const SECONDS_PER_HOUR = 3_600
const SECONDS_PER_DAY = 86_400
const BEARER_FORMAT = /^Bearer ([\w-]{43})$/

interface CreditPrices {
  agentCreditsPerDay: number
  /** For agents that think. Missing while there is no AI. */
  agentAiCreditsPerDay: number | undefined
  otcDealCredits: number
}

export interface ApiServices {
  /** Addresses and public keys that clients need. They also get the prices. */
  publicConfig: Record<string, unknown>
  prices: CreditPrices
  sessions: SessionStore
  jobs: JobStore
  minds: MindStore
  deals: DealStore
  ai: AiProxy
  attestation: AttestationRelay
  /** Missing until the project token has launched. */
  payments: CreditPayments | undefined
  holderRewards: HolderRewards | undefined
  findPool: (token: Address) => Promise<PoolKey>
  checkToken: (poolKey: PoolKey) => Promise<TokenCheck>
}

interface ApiOptions {
  requestsPerMinute: number
  allowedOrigin: string
  clientOf: ClientOf
}

export function createApi(services: ApiServices, options: ApiOptions) {
  const api = new Hono()
  /** Routes that make the server or the provider work harder add more. */
  const uses = limitRequests(options.requestsPerMinute, options.clientOf)
  const { prices } = services
  /** Gives the credits back when there was nothing to deliver. */
  const charge = <Goods>(bearer: string, credits: number, deliver: () => Goods): Goods => {
    const price = credits * MICROS_PER_CREDIT
    services.sessions.spend(bearer, price)
    try {
      return deliver()
    } catch (error) {
      services.sessions.refund(bearer, price)
      throw error
    }
  }

  api.use(cors({ origin: options.allowedOrigin, exposeHeaders: ISSUER_CHAIN_HEADERS }))
  api.use(uses(1))
  api.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new AppError(413, 'TOO_LARGE', 'The request is larger than 1 MB')
      },
    }),
  )
  api.notFound(() => {
    throw new AppError(404, 'NOT_FOUND', 'There is nothing at this address')
  })
  api.onError(answerError)

  api.get('/config', (context) => json(context, { ...services.publicConfig, ...prices }))

  api.post('/credits/quote', async (context) => {
    const { payToken, blinded } = await parseBody(context, schemas.quoteRequest)
    return json(context, await launched(services.payments).quote(payToken, blinded))
  })
  api.post('/credits/claim', async (context) => {
    const claim = await parseBody(context, schemas.paymentClaimRequest)
    return json(context, { signatures: await launched(services.payments).claim(claim) })
  })

  // Accounts and tokens travel in the body, because addresses in URLs end up in proxy logs.
  api.post('/holders/status', async (context) => {
    const { account } = await parseBody(context, schemas.holderRequest)
    return json(context, await launched(services.holderRewards).status(account))
  })
  api.post('/holders/claim', async (context) => {
    const claim = await parseBody(context, schemas.dailyClaimRequest)
    return json(context, { signatures: await launched(services.holderRewards).claim(claim) })
  })

  api.post('/sessions', async (context) => {
    const bearer = requireBearer(context)
    const { tokens } = await parseBody(context, schemas.redeemRequest)
    services.sessions.redeem(tokens, bearer)
    return json(context, { balanceMicros: services.sessions.balance(bearer) })
  })
  api.get('/sessions', (context) => json(context, { balanceMicros: services.sessions.balance(requireBearer(context)) }))

  api.get('/ai/models', async (context) => json(context, { models: await services.ai.models() }))
  // These routes mirror the provider's, so its SDK can use `/ai/v1` as base URL.
  api.post('/ai/v1/chat/completions', async (context) => {
    const bearer = requireBearer(context)
    const { body } = await services.ai.chat(bearer, await readJson(context), context.req.raw.headers)
    return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
  })
  api.get('/ai/v1/*', uses(2), async (context) => {
    const { pathname, search } = new URL(context.req.url)
    const evidence = await services.ai.evidence(pathname.replace('/ai/v1/', '') + search, optionalBearer(context))
    return new Response(evidence.body, { status: evidence.status, headers: { 'content-type': 'application/json' } })
  })

  api.get('/attestation/intel/*', async (context) => {
    const { pathname, search } = new URL(context.req.url)
    return services.attestation.certificate(pathname.replace('/attestation/intel', '') + search)
  })
  api.get('/attestation/amd/*', async (context) => {
    const { pathname, search } = new URL(context.req.url)
    return services.attestation.amdCertificate(pathname.replace('/attestation/amd', '') + search)
  })
  api.post('/attestation/nvidia', uses(2), async (context) => services.attestation.gpuVerdict(await readJson(context)))

  api.post('/agent/jobs', async (context) => {
    const bearer = requireBearer(context)
    const { sealedRule, days, thinks, isPledged } = await parseBody(context, schemas.agentJobRequest)
    if (!isPledged) throw new AppError(400, 'OUTDATED_PAGE', 'This page is out of date. Reload it and send the order again')
    const creditsPerDay = thinks ? prices.agentAiCreditsPerDay : prices.agentCreditsPerDay
    if (creditsPerDay === undefined) throw new AppError(503, 'AI_NOT_CONFIGURED', 'Agents that think are not available yet')
    // A full hour, because the exact second would tell when the agent was created.
    const hours = Math.ceil(Date.now() / 1000 / SECONDS_PER_HOUR)
    const expiresAt = hours * SECONDS_PER_HOUR + days * SECONDS_PER_DAY
    const id = charge(bearer, days * creditsPerDay, () => services.jobs.add(sealedRule, expiresAt, thinks))
    return json(context, { id, expiresAt })
  })
  api.get('/agent/jobs/:id', (context) => json(context, { status: services.jobs.status(context.req.param('id')) }))
  api.get('/agent/jobs/:id/diary', (context) => {
    const { after } = parse(schemas.messagesQuery, context.req.query())
    return json(context, { pages: services.minds.diary(context.req.param('id'), after) })
  })
  api.delete('/agent/jobs/:id', (context) => {
    services.jobs.stop(context.req.param('id'))
    return json(context, { status: services.jobs.status(context.req.param('id')) })
  })

  api.post('/tokens/pool', uses(4), async (context) => {
    const { token } = await parseBody(context, schemas.poolRequest)
    return json(context, { poolKey: await services.findPool(token) })
  })
  api.post('/tokens/check', uses(4), async (context) => {
    const { poolKey } = await parseBody(context, schemas.tokenCheckRequest)
    return json(context, await services.checkToken(poolKey))
  })

  api.post('/otc/deals', uses(4), async (context) => {
    const bearer = requireBearer(context)
    const { ciphertext, expiresAt } = await parseBody(context, schemas.dealRequest)
    return json(context, { id: charge(bearer, prices.otcDealCredits, () => services.deals.create(ciphertext, expiresAt)) })
  })
  api.get('/otc/deals/:id', (context) => json(context, { ciphertext: services.deals.read(context.req.param('id')) }))
  api.post('/otc/deals/:id/messages', async (context) => {
    const { ciphertext } = await parseBody(context, schemas.messageRequest)
    services.deals.addMessage(context.req.param('id'), ciphertext)
    return json(context, {})
  })
  api.get('/otc/deals/:id/messages', (context) => {
    const { after } = parse(schemas.messagesQuery, context.req.query())
    return json(context, { messages: services.deals.messages(context.req.param('id'), after) })
  })

  return api
}

function launched<T>(service: T | undefined): T {
  if (!service) throw new AppError(503, 'NOT_LAUNCHED', 'This opens after the token launch')
  return service
}

function requireBearer(context: Context): string {
  const bearer = optionalBearer(context)
  if (!bearer) throw sessionRequired()
  return bearer
}

function optionalBearer(context: Context): string | undefined {
  return context.req.header('authorization')?.match(BEARER_FORMAT)?.[1]
}

async function readJson(context: Context): Promise<unknown> {
  try {
    return await context.req.json()
  } catch {
    throw invalidRequest()
  }
}

async function parseBody<T>(context: Context, schema: z.ZodType<T, unknown>): Promise<T> {
  return parse(schema, await readJson(context))
}

function parse<T>(schema: z.ZodType<T, unknown>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) throw invalidRequest()
  return result.data
}

/** JSON has no integers above 2^53, so bigints travel as decimal strings. */
function json(context: Context, value: unknown): Response {
  const text = JSON.stringify(value, (_, item) => (typeof item === 'bigint' ? item.toString() : item))
  return context.body(text, 200, { 'content-type': 'application/json' })
}

function invalidRequest(): AppError {
  return new AppError(400, 'INVALID_REQUEST', 'The request is malformed')
}
