import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeEventTopics, zeroAddress, type Address, type Hex } from 'viem'
import { poolManagerAbi } from '../src/chain/abis.ts'
import type { InkClient } from '../src/chain/client.ts'
import { PoolFinder, type ListedPair } from '../src/chain/pool-finder.ts'
import { poolIdOf, type PoolKey } from '../src/chain/pools.ts'

const TOKEN: Address = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258'
const STABLECOIN: Address = '0x2D270e6886d130D724215A266106e6832161EAEd'
const HEAD = { number: 5_000_000n, timestamp: 1_790_000_000n }

const poolWith = (fee: number, currency0: Address = zeroAddress): PoolKey => ({
  currency0,
  currency1: TOKEN,
  fee,
  tickSpacing: 60,
  hooks: zeroAddress,
})
const listed = (key: PoolKey, liquidity: number, ageSeconds = 100_000): ListedPair => ({
  pairAddress: poolIdOf(key),
  liquidity: { usd: liquidity },
  pairCreatedAt: (Number(HEAD.timestamp) - ageSeconds) * 1_000,
})

/** Answers log queries the way Ink's RPC does, including its limit on the block range. */
function chainWith(pools: { key: PoolKey; block: bigint }[]) {
  const queries: { fromBlock: bigint; toBlock: bigint }[] = []
  const client = {
    getBlock: async () => HEAD,
    getContractEvents: async ({ args, fromBlock, toBlock }: { args: { id: Hex }; fromBlock: bigint; toBlock: bigint }) => {
      assert.ok(toBlock - fromBlock < 1_000n, 'Ink refuses larger ranges')
      assert.ok(toBlock <= HEAD.number, 'Ink refuses blocks that do not exist yet')
      queries.push({ fromBlock, toBlock })
      return pools
        .filter(({ key, block }) => poolIdOf(key) === args.id && block >= fromBlock && block <= toBlock)
        .map(({ key }) => ({ args: { id: poolIdOf(key), ...key } }))
    },
  } as unknown as InkClient
  return { client, queries }
}

test('finds the settings of the deepest ETH pool', async () => {
  const [shallow, deep] = [poolWith(3_000), poolWith(500)]
  const { client } = chainWith([shallow, deep].map((key) => ({ key, block: HEAD.number - 100_000n })))
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => [listed(shallow, 10), listed(deep, 9_000)] })
  assert.deepEqual(await finder.find(TOKEN), deep)
})

test('finds a pool that was created a minute ago', async () => {
  const key = poolWith(500)
  const { client } = chainWith([{ key, block: HEAD.number - 60n }])
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => [listed(key, 9_000, 60)] })
  assert.deepEqual(await finder.find(TOKEN), key)
})

test('skips pools of other versions and pools that do not trade against ETH', async () => {
  const [stable, eth] = [poolWith(100, STABLECOIN), poolWith(500)]
  const { client } = chainWith([stable, eth].map((key) => ({ key, block: HEAD.number - 100_000n })))
  const older: ListedPair = { pairAddress: TOKEN, liquidity: { usd: 1_000_000 }, pairCreatedAt: 0 }
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => [older, listed(stable, 50_000), listed(eth, 1)] })
  assert.deepEqual(await finder.find(TOKEN), eth)
})

test('a token without an ETH pool is reported as such', async () => {
  const { client } = chainWith([])
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => [] })
  await assert.rejects(finder.find(TOKEN), { code: 'NO_ETH_POOL' })
})

test('a found pool is remembered', async () => {
  const key = poolWith(500)
  const { client, queries } = chainWith([{ key, block: HEAD.number - 100_000n }])
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => [listed(key, 1)] })
  await finder.find(TOKEN)
  await finder.find(TOKEN)
  assert.equal(queries.length, 1)
})

test('the event matches the one Uniswap emits', () => {
  const key = poolWith(500)
  const [signature] = encodeEventTopics({ abi: poolManagerAbi, eventName: 'Initialize', args: { id: poolIdOf(key) } })
  assert.equal(signature, '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438')
})

test('a deeper pool that opens later is found after a while', async () => {
  const [first, deeper] = [poolWith(3_000), poolWith(500)]
  const { client } = chainWith([first, deeper].map((key) => ({ key, block: HEAD.number - 100_000n })))
  const pairs = [listed(first, 10)]
  const clock = { now: 0 }
  const finder = new PoolFinder({ client, poolManager: zeroAddress, listPairs: async () => pairs, now: () => clock.now })
  await finder.find(TOKEN)
  pairs.push(listed(deeper, 9_000))
  assert.deepEqual(await finder.find(TOKEN), first)
  clock.now += 10 * 60_000
  assert.deepEqual(await finder.find(TOKEN), deeper)
})
