import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zeroAddress, type Address, type Hex } from 'viem'
import type { InkClient } from '../src/chain/client.ts'
import { MarketIndex } from '../src/market/market-index.ts'

const POOL: Hex = `0x${'aa'.repeat(32)}`
const OTHER_POOL: Hex = `0x${'bb'.repeat(32)}`
const TRADER: Address = '0x00000000000000000000000000000000000A11ce'
const HEAD_TIME = 1_790_000_000
const ETHER = 10n ** 18n
/** One token costs 0.01 ETH. */
const SQRT_PRICE = 10n * 2n ** 96n
const CONFIRMATIONS = 3

interface FakeSwap {
  block: number
  id?: Hex
  amount0?: bigint
  amount1?: bigint
  sqrtPriceX96?: bigint
  logIndex?: number
}

function chainWith(swaps: FakeSwap[], { head = 1_000_000, maxRange = 10_000 } = {}) {
  const chain = { head, swaps, isDown: false, lookups: 0, queries: [] as { from: number; to: number; ids: Hex[] }[] }
  const client = {
    getBlock: async () => ({ number: BigInt(chain.head), timestamp: BigInt(HEAD_TIME + chain.head - head) }),
    getLogs: async ({ args, fromBlock, toBlock }: { args: { id: Hex[] }; fromBlock: bigint; toBlock: bigint }) => {
      if (chain.isDown) throw new Error('RPC is down')
      if (toBlock - fromBlock >= BigInt(maxRange)) throw new Error('Range is too large')
      chain.queries.push({ from: Number(fromBlock), to: Number(toBlock), ids: args.id })
      return chain.swaps
        .filter(({ block, id = POOL }) => block >= fromBlock && block <= toBlock && args.id.includes(id))
        .map(({ block, id = POOL, amount0 = -ETHER, amount1 = 100n * ETHER, sqrtPriceX96 = SQRT_PRICE, logIndex = 0 }) => ({
          blockNumber: BigInt(block),
          logIndex,
          transactionHash: hashOf(block),
          args: { id, amount0, amount1, sqrtPriceX96 },
        }))
    },
    getTransaction: async () => {
      chain.lookups++
      if (chain.isDown) throw new Error('RPC is down')
      return { from: TRADER }
    },
  }
  return { chain, client: client as unknown as InkClient }
}

const hashOf = (block: number): Hex => `0x${block.toString(16).padStart(64, '0')}`

function indexOf(client: InkClient, historySeconds = 25_000): MarketIndex {
  return new MarketIndex({ client, poolManager: zeroAddress, confirmations: CONFIRMATIONS, historySeconds })
}

async function catchUp(index: MarketIndex): Promise<void> {
  for (let round = 0; round < 50 && !index.isComplete; round++) await index.sync()
  assert.ok(index.isComplete, 'the index never finished reading history')
}

test('history and new swaps end up in the same series', async () => {
  const { chain, client } = chainWith([{ block: 980_000 }, { block: 999_000 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.equal(index.series(POOL)!.totalsSince(0).trades, 2)

  chain.swaps.push({ block: 1_000_002 })
  chain.head += 10
  await index.sync()
  assert.equal(index.series(POOL)!.totalsSince(0).trades, 3)
})

test('every block is read exactly once', async () => {
  const { chain, client } = chainWith([])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  for (const step of [1, 0, 7]) {
    chain.head += step
    await index.sync()
  }
  const ranges = chain.queries.toSorted((a, b) => a.from - b.from)
  for (const [position, range] of ranges.slice(1).entries()) assert.equal(range.from, ranges[position]!.to + 1)
  assert.equal(ranges.at(-1)!.to, chain.head - CONFIRMATIONS)
})

test('a swap is priced in ETH per whole token and knows its direction', async () => {
  const { client } = chainWith([
    { block: 999_000 },
    { block: 999_100, amount0: 2n * ETHER, amount1: -200n * ETHER },
  ])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  const [latest, first] = index.trades(POOL)
  assert.deepEqual(
    [latest, first].map((trade) => [trade!.side, trade!.eth, trade!.tokens, Number(trade!.price.toFixed(6))]),
    [
      ['sell', 2, 200, 0.01],
      ['buy', 1, 100, 0.01],
    ],
  )
  assert.equal(first!.time, HEAD_TIME - 1_000)
})

test('tokens with fewer decimals are priced right', async () => {
  const { client } = chainWith([{ block: 999_000, amount1: 100_000_000n, sqrtPriceX96: 2n ** 96n / 100_000n }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 6 }])
  await catchUp(index)
  const [trade] = index.trades(POOL)
  assert.equal(Number(trade!.price.toFixed(6)), 0.01)
  assert.equal(trade!.tokens, 100)
})

test('a smaller range is tried when the node refuses a large one', async () => {
  const { client } = chainWith([{ block: 980_000 }], { maxRange: 1_000 })
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.equal(index.trades(POOL).length, 1)
})

test('nothing is lost or counted twice when the node goes down for a while', async () => {
  const { chain, client } = chainWith([{ block: 999_990 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  chain.swaps.push({ block: 1_000_005 })
  chain.head += 20
  chain.isDown = true
  await assert.rejects(index.sync())
  chain.isDown = false
  for (let round = 0; round < 5; round++) await index.sync()
  assert.equal(index.series(POOL)!.totalsSince(0).trades, 2)
})

test('a pool added later gets its own history', async () => {
  const { client } = chainWith([{ block: 990_000 }, { block: 990_000, id: OTHER_POOL }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  index.track([
    { id: POOL, decimals: 18 },
    { id: OTHER_POOL, decimals: 18 },
  ])
  await catchUp(index)
  assert.equal(index.trades(POOL).length, 1)
  assert.equal(index.trades(OTHER_POOL).length, 1)
})

test('a pool that leaves the list is forgotten', async () => {
  const { client } = chainWith([{ block: 999_000 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  index.track([])
  await index.sync()
  assert.equal(index.series(POOL), undefined)
  assert.deepEqual(index.trades(POOL), [])
})

test('trades name the wallet that sent them once it has been looked up', async () => {
  const { client } = chainWith([{ block: 999_000 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  await index.nameTraders(POOL)
  assert.equal(index.trades(POOL)[0]!.trader, TRADER)
})

test('a node that cannot name a trader gets a break before it is asked again', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: HEAD_TIME * 1_000 })
  const { chain, client } = chainWith([{ block: 999_000 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  chain.isDown = true
  await index.nameTraders(POOL)
  await index.nameTraders(POOL)
  assert.equal(chain.lookups, 1)

  chain.isDown = false
  context.mock.timers.tick(60_000)
  await index.nameTraders(POOL)
  assert.equal(index.trades(POOL)[0]!.trader, TRADER)
})

test('two visitors at once cost one lookup', async () => {
  const { chain, client } = chainWith([{ block: 999_000 }])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  await Promise.all([index.nameTraders(POOL), index.nameTraders(POOL)])
  assert.equal(chain.lookups, 1)
})

test('trades stay in the order of the chain, newest first', async () => {
  const { client } = chainWith([
    { block: 985_000 },
    { block: 999_000 },
    { block: 999_500 },
  ])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.deepEqual(
    index.trades(POOL).map(({ hash }) => hash),
    [999_500, 999_000, 985_000].map(hashOf),
  )
})

test('an order split over several swaps shows up as one trade', async () => {
  const { client } = chainWith([
    { block: 999_000, logIndex: 1 },
    { block: 999_000, logIndex: 4, sqrtPriceX96: 5n * 2n ** 96n },
  ])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.deepEqual(
    index.trades(POOL).map(({ side, eth, tokens, price }) => [side, eth, tokens, Number(price.toFixed(4))]),
    [['buy', 2, 200, 0.04]],
  )
})

test('a token that buys itself back during a sale does not turn the seller into a buyer', async () => {
  const { client } = chainWith([
    { block: 999_000, logIndex: 1, amount0: -ETHER / 100n, amount1: ETHER },
    { block: 999_000, logIndex: 4, amount0: ETHER, amount1: -101n * ETHER },
  ])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.deepEqual(
    index.trades(POOL).map(({ side, eth, tokens }) => [side, eth, tokens]),
    [['sell', 0.99, 100]],
  )
})

test('dust moves the price but does not crowd out real trades', async () => {
  const { client } = chainWith([
    { block: 999_000 },
    { block: 999_001, amount0: -(10n ** 12n), amount1: 10n ** 14n },
  ])
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await catchUp(index)
  assert.equal(index.trades(POOL).length, 1)
  assert.equal(index.series(POOL)!.totalsSince(0).trades, 2)
})

test('the recent past of every pool comes before the distant past of any', async () => {
  const { chain, client } = chainWith([], { maxRange: 1_000 })
  const index = indexOf(client)
  index.track([{ id: POOL, decimals: 18 }])
  await index.sync()
  await index.sync()
  index.track([
    { id: POOL, decimals: 18 },
    { id: OTHER_POOL, decimals: 18 },
  ])
  chain.queries.length = 0
  await index.sync()
  assert.ok(chain.queries.every(({ ids }) => ids.includes(OTHER_POOL)))
})
