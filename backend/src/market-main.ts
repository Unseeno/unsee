import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { createPublicClient, http } from 'viem'
import { ink } from 'viem/chains'
import { POOL_MANAGER } from './chain/addresses.ts'
import { PoolFinder } from './chain/pool-finder.ts'
import { checkToken } from './chain/token-check.ts'
import { loadMarketConfig } from './config.ts'
import { answerError } from './http/answer-error.ts'
import { clientBehind, limitRequests } from './http/rate-limit.ts'
import { ActivityIndex } from './market/activity.ts'
import { CoinDirectory, geckoPages, readGeckoPage } from './market/coin-directory.ts'
import { LogoStore } from './market/logos.ts'
import { MarketIndex } from './market/market-index.ts'
import { Market } from './market/market.ts'
import { askGrok, MoodWatch } from './market/mood.ts'
import { createMarketApi } from './market/routes.ts'
import { TrapWatch } from './market/trap-watch.ts'
import { repeat } from './repeat.ts'

/** Lets a block settle on every node behind the RPC address before it is read. */
const CONFIRMATIONS = 2
const SECONDS_PER_DAY = 86_400
const ACTIVITY_DAYS = 30
/** The most traded ones. Hardly anybody on X talks about the others. */
const COINS_WITH_MOOD = 6

const config = loadMarketConfig(process.env)
const client = createPublicClient({
  chain: ink,
  transport: http(config.MARKET_RPC_URL, { batch: { batchSize: 40 }, timeout: 20_000 }),
})
const directory = new CoinDirectory({
  pages: geckoPages(config.PROJECT_TOKEN),
  readPage: readGeckoPage,
  pauseMs: 13_000,
  projectToken: config.PROJECT_TOKEN,
})
const history = new MarketIndex({
  client,
  poolManager: POOL_MANAGER,
  confirmations: CONFIRMATIONS,
  historySeconds: Math.round(config.MARKET_HISTORY_DAYS * SECONDS_PER_DAY),
})
const poolFinder = new PoolFinder({
  client,
  poolManager: POOL_MANAGER,
  listPairs: async (token) =>
    directory.coins
      .filter(({ address }) => address === token)
      .map(({ poolId, createdAt }) => ({ pairAddress: poolId, pairCreatedAt: createdAt * 1_000 })),
})
const traps = new TrapWatch({ check: async (token) => checkToken(client, await poolFinder.find(token)) })
const market = new Market({ directory, history, traps })
const logos = new LogoStore({ urlOf: (address) => market.logoUrl(address) })
const moods =
  config.GROK_API_KEY === undefined
    ? undefined
    : new MoodWatch({
        ask: askGrok(config.GROK_API_KEY),
        coins: () =>
          market
            .coins()
            .filter(({ isTrap }) => !isTrap)
            .sort((a, b) => b.volumeUsd - a.volumeUsd)
            .slice(0, COINS_WITH_MOOD),
      })

const activity =
  config.OPERATOR_ADDRESS === undefined
    ? undefined
    : new ActivityIndex({
        client,
        operator: config.OPERATOR_ADDRESS,
        historySeconds: ACTIVITY_DAYS * SECONDS_PER_DAY,
        ownWallets: config.OWN_WALLETS,
      })

const server = new Hono()
server.onError(answerError)
server.use(cors({ origin: config.ALLOWED_ORIGIN }))
server.use(limitRequests(config.MARKET_REQUESTS_PER_MINUTE, clientBehind(config.CLIENT_IP_HEADER))(1))
server.use(compress())
server.route('/market', createMarketApi({ market, logos, latestMood: () => moods?.latest(), activity: () => activity?.view() }))

repeat('Coin list', 240_000, () => directory.refresh())
repeat('Swap history', 1_500, async () => {
  history.track(directory.coins.map(({ poolId, decimals }) => ({ id: poolId, decimals })))
  await history.sync()
})
repeat('Trap check', 15_000, () => traps.refresh(directory.coins.map(({ address }) => address)))
if (activity) repeat('Activity', 10_000, () => activity.sync())

serve({ fetch: server.fetch, hostname: config.MARKET_HOST, port: config.MARKET_PORT }, ({ port }) =>
  console.log(`Market data listening on port ${port}`),
)
