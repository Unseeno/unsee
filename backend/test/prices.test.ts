import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { parseEther, zeroAddress, type Address, type Hex } from 'viem'
import { ETH_USD_POOL_ID, STABLECOINS } from '../src/chain/addresses.ts'
import { poolIdOf, type PoolKey } from '../src/chain/pools.ts'
import { PriceFeed } from '../src/credits/prices.ts'
import { openDatabase } from '../src/db.ts'

const projectToken: Address = '0x00000000000000000000000000000000000000aa'
const projectPool: PoolKey = { currency0: zeroAddress, currency1: projectToken, fee: 0, tickSpacing: 60, hooks: zeroAddress }
const Q96 = 2n ** 96n

let sqrtPrices: Map<Hex, bigint>
let now: number
let feed: PriceFeed
let db: ReturnType<typeof openDatabase>

const createFeed = (warmUpMs: number) =>
  new PriceFeed({ db, readSqrtPrice: async (poolId) => sqrtPrices.get(poolId)!, projectPool, warmUpMs, now: () => now })

/** Lets time pass while the feed samples every minute. */
async function watch(watched: PriceFeed, minutes: number): Promise<void> {
  for (let minute = 0; minute < minutes; minute++) {
    now += 60_000
    await watched.sample()
  }
}

beforeEach(() => {
  now = 0
  db = openDatabase(':memory:')
  // 1 micro-dollar buys 4e8 wei, so 1 ETH costs 2,500 USD. One ETH buys 10,000 project tokens.
  sqrtPrices = new Map([
    [ETH_USD_POOL_ID, 20_000n * Q96],
    [poolIdOf(projectPool), 100n * Q96],
  ])
  feed = createFeed(0)
})

test('prices ETH, stablecoins and the project token', async () => {
  assert.equal(await feed.amountFor(zeroAddress, 2_500_000_000), parseEther('1'))
  assert.equal(await feed.amountFor(STABLECOINS[0]!, 1_230_000), 1_230_000n)
  assert.equal(await feed.amountFor(projectToken, 2_500_000_000), parseEther('10000'))
})

test('refuses other assets, and the project token before it has a pool', async () => {
  assert.equal(await feed.amountFor('0x00000000000000000000000000000000000000bb', 1), undefined)
  const early = new PriceFeed({ db, readSqrtPrice: async () => Q96, warmUpMs: 0, now: () => now })
  assert.equal(await early.amountFor(projectToken, 1), undefined)
})

test('pumping the token does not make credits cheaper until the pump has lasted ten minutes', async () => {
  await feed.sample()
  sqrtPrices.set(poolIdOf(projectPool), 50n * Q96)
  now += 60_000
  assert.equal(await feed.amountFor(projectToken, 2_500_000_000), parseEther('10000'))

  now += 600_000
  assert.equal(await feed.amountFor(projectToken, 2_500_000_000), parseEther('2500'))
})

test('a falling token price applies at once', async () => {
  await feed.sample()
  sqrtPrices.set(poolIdOf(projectPool), 200n * Q96)
  assert.equal(await feed.amountFor(projectToken, 2_500_000_000), parseEther('40000'))
})

test('after a start it takes stablecoins only, until it has watched the pools long enough', async () => {
  const restarted = createFeed(10 * 60_000)
  await restarted.sample()
  assert.equal(await restarted.amountFor(STABLECOINS[0]!, 5), 5n)

  await watch(restarted, 9)
  await assert.rejects(restarted.amountFor(zeroAddress, 5), { status: 503, code: 'PRICES_NOT_READY' })
  await assert.rejects(restarted.amountFor(projectToken, 5), { status: 503, code: 'PRICES_NOT_READY' })

  await watch(restarted, 1)
  assert.equal(await restarted.amountFor(zeroAddress, 2_500_000_000), parseEther('1'))
  assert.equal(await restarted.amountFor(projectToken, 2_500_000_000), parseEther('10000'))
})

test('a quick restart keeps what it has seen, both the warm-up and the highest price', async () => {
  const first = createFeed(5 * 60_000)
  await first.sample()
  await watch(first, 4)
  now += 60_000
  sqrtPrices.set(poolIdOf(projectPool), 50n * Q96)
  const restarted = createFeed(5 * 60_000)
  assert.equal(await restarted.amountFor(zeroAddress, 2_500_000_000), parseEther('1'))
  assert.equal(await restarted.amountFor(projectToken, 2_500_000_000), parseEther('10000'))
})

test('a longer stop starts the warm-up again, even while old samples still count', async () => {
  const first = createFeed(5 * 60_000)
  await first.sample()
  await watch(first, 5)
  now += 9 * 60_000
  sqrtPrices.set(poolIdOf(projectPool), 50n * Q96)
  const restarted = createFeed(5 * 60_000)
  await assert.rejects(restarted.amountFor(projectToken, 5), { code: 'PRICES_NOT_READY' })
  await watch(restarted, 2)
  await assert.rejects(restarted.amountFor(projectToken, 5), { code: 'PRICES_NOT_READY' })
})

test('a pool that was not watched yet needs its own warm-up', async () => {
  const restarted = createFeed(60_000)
  await restarted.amountFor(zeroAddress, 5).catch(() => {})
  now += 60_000
  assert.equal(await restarted.amountFor(zeroAddress, 2_500_000_000), parseEther('1'))
  await assert.rejects(restarted.amountFor(projectToken, 5), { code: 'PRICES_NOT_READY' })
})

test('watches the pools again from the beginning after an interruption', async () => {
  const interrupted = createFeed(60_000)
  await interrupted.sample()
  now += 60_000
  await interrupted.sample()

  now += 10 * 60_000
  await interrupted.sample()
  await assert.rejects(interrupted.amountFor(zeroAddress, 5), { code: 'PRICES_NOT_READY' })
})
