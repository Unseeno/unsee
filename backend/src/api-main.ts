import { serve } from '@hono/node-server'
import { ink } from 'viem/chains'
import { JobStore } from './agent/jobs.ts'
import { MindStore } from './agent/mind-store.ts'
import { AttestationRelay, CHIP_MAKERS } from './ai/attestation-relay.ts'
import { AiProxy } from './ai/proxy.ts'
import { backUpCredits } from './backup.ts'
import { createInkClient } from './chain/client.ts'
import { readSqrtPrice } from './chain/pools.ts'
import { listPairsOnDexScreener, PoolFinder } from './chain/pool-finder.ts'
import { checkToken } from './chain/token-check.ts'
import { loadApiConfig } from './config.ts'
import { HolderRewards } from './credits/holder-rewards.ts'
import { CreditIssuer } from './credits/issuer.ts'
import { CreditPayments } from './credits/payments.ts'
import { PriceFeed } from './credits/prices.ts'
import { SessionStore } from './credits/sessions.ts'
import { openDatabase, purgeDeleted } from './db.ts'
import { createApi } from './http/api.ts'
import { clientBehind } from './http/rate-limit.ts'
import { DealStore } from './otc/deals.ts'
import { repeat } from './repeat.ts'

const CONFIRMATIONS = 5n
const HOUR = 3_600_000

const config = loadApiConfig(process.env)
const { secrets, projectPool } = config
const db = openDatabase(config.DATABASE_FILE)
const client = createInkClient(config.RPC_URL)
const issuer = new CreditIssuer(secrets.issuerKeys)
const sessions = new SessionStore(db, issuer)
const deals = new DealStore(db)
const jobs = new JobStore(db)
sessions.releaseHolds()

const prices = new PriceFeed({
  db,
  readSqrtPrice: (poolId) => readSqrtPrice(client, config.POOL_MANAGER_ADDRESS, poolId),
  projectPool,
  warmUpMs: config.PRICE_WARM_UP_SECONDS * 1_000,
})
const poolFinder = new PoolFinder({ client, poolManager: config.POOL_MANAGER_ADDRESS, listPairs: listPairsOnDexScreener })

const api = createApi(
  {
    publicConfig: {
      chainId: ink.id,
      issuerPublicKeys: issuer.publicKeys,
      enginePublicKey: config.ENGINE_PUBLIC_KEY,
      operator: config.OPERATOR_ADDRESS,
      priceGate: config.PRICE_GATE_ADDRESS,
      protocolFeeBps: config.PROTOCOL_FEE_BPS,
      projectToken: projectPool?.currency1,
    },
    prices: {
      agentCreditsPerDay: config.AGENT_CREDITS_PER_DAY,
      agentAiCreditsPerDay: config.AI_API_KEY ? config.AGENT_AI_CREDITS_PER_DAY : undefined,
      otcDealCredits: config.OTC_DEAL_CREDITS,
    },
    sessions,
    jobs,
    minds: new MindStore(db),
    deals,
    attestation: new AttestationRelay(CHIP_MAKERS),
    ai: new AiProxy({
      sessions,
      baseUrl: config.AI_BASE_URL,
      apiKey: config.AI_API_KEY,
      markupPercent: config.AI_MARKUP_PERCENT,
      maxOutputTokens: config.AI_MAX_OUTPUT_TOKENS,
    }),
    payments:
      projectPool &&
      new CreditPayments({
        issuer,
        quoteKey: secrets.quoteKey,
        treasury: config.TREASURY_ADDRESS,
        client,
        confirmations: CONFIRMATIONS,
        priceOf: (asset, micros) => prices.amountFor(asset, micros),
      }),
    holderRewards:
      projectPool && new HolderRewards({ db, issuer, token: projectPool.currency1, client, dailyCredits: config.DAILY_HOLDER_CREDITS }),
    findPool: (token) => poolFinder.find(token),
    checkToken: (poolKey) => checkToken(client, poolKey),
  },
  {
    requestsPerMinute: config.REQUESTS_PER_MINUTE,
    allowedOrigin: config.ALLOWED_ORIGIN,
    clientOf: clientBehind(config.CLIENT_IP_HEADER),
  },
)

if (projectPool) repeat('Price sampling', 60_000, () => prices.sample())
repeat('Expired data cleanup', HOUR, async () => {
  deals.deleteExpired()
  jobs.deleteExpired()
})
repeat('Backup of credits', 6 * HOUR, async () => void backUpCredits(config.DATABASE_FILE, new Date()))
repeat('Erasure of deleted data', 60_000, async () => void purgeDeleted(db))

serve({ fetch: api.fetch, hostname: config.HOST, port: config.PORT }, ({ port }) => console.log(`API listening on port ${port}`))
