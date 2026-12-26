import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, type Address, type Hex } from 'viem'
import { WETH } from '../src/chain/addresses.ts'
import type { InkClient } from '../src/chain/client.ts'
import { ActivityIndex } from '../src/market/activity.ts'

const OPERATOR: Address = '0x00000000000000000000000000000000000000f1'
const COIN: Address = '0x00000000000000000000000000000000000000c1'
const ALICE: Address = '0x00000000000000000000000000000000000A11ce'
const OURS: Address = '0x00000000000000000000000000000000000000d1'
const HEAD_TIME = 1_790_000_000
const DAY = 86_400

interface FakeTrade {
  block: number
  user?: Address
  /** Who sent the transaction. The engine, unless somebody imitates it. */
  sender?: Address
  gives: [Address, bigint]
  gets: [Address, bigint]
}

function chainWith(trades: FakeTrade[], head = 5_000_000) {
  const chain = { head, isDown: false, queries: [] as { from: number; to: number; zone: Address }[] }
  const client = {
    getTransaction: async ({ hash }: { hash: Hex }) => ({ from: trades.find(({ block }) => hashOf(block) === hash)!.sender ?? OPERATOR }),
    getBlock: async () => ({ number: BigInt(chain.head), timestamp: BigInt(HEAD_TIME + chain.head - head) }),
    getLogs: async ({ args, fromBlock, toBlock }: { args: { zone: Address }; fromBlock: bigint; toBlock: bigint }) => {
      if (chain.isDown) throw new Error('RPC is down')
      chain.queries.push({ from: Number(fromBlock), to: Number(toBlock), zone: args.zone })
      return trades
        .filter(({ block }) => block >= fromBlock && block <= toBlock)
        .map(({ block, user = ALICE, gives, gets }) => ({
          blockNumber: BigInt(block),
          transactionHash: hashOf(block),
          args: {
            offerer: user,
            offer: [{ token: gives[0], amount: gives[1] }],
            consideration: [{ token: gets[0], amount: gets[1], recipient: user }],
          },
        }))
    },
  } as unknown as InkClient
  return { chain, client }
}

const hashOf = (block: number): Hex => `0x${block.toString(16).padStart(64, '0')}`
const indexOf = (client: InkClient) => new ActivityIndex({ client, operator: OPERATOR, historySeconds: 2 * DAY, ownWallets: [OURS] })

test('adds up what the engine settled, newest first and without wallets', async () => {
  const { chain, client } = chainWith([
    { block: 4_999_000, gives: [WETH, parseEther('0.5')], gets: [COIN, 100n] },
    { block: 4_999_900, gives: [COIN, 100n], gets: [WETH, parseEther('0.7')] },
  ])
  const index = indexOf(client)
  await index.sync()
  assert.deepEqual(index.view(), {
    since: HEAD_TIME - 2 * DAY,
    trades: 2,
    wallets: 1,
    eth: 1.2,
    recent: [
      { hash: hashOf(4_999_900), time: HEAD_TIME - 100, side: 'sell', token: COIN, eth: 0.7 },
      { hash: hashOf(4_999_000), time: HEAD_TIME - 1_000, side: 'buy', token: COIN, eth: 0.5 },
    ],
  })
  assert.ok(chain.queries.every(({ zone, from, to }) => zone === OPERATOR && to - from < 10_000))
})

test("leaves out our own wallets' trades", async () => {
  const index = indexOf(chainWith([{ block: 4_999_000, user: OURS, gives: [WETH, 1n], gets: [COIN, 1n] }]).client)
  await index.sync()
  assert.equal(index.view()!.trades, 0)
})

test('ignores orders that only name the engine but were settled by somebody else', async () => {
  const index = indexOf(chainWith([{ block: 4_999_000, sender: ALICE, gives: [WETH, parseEther('900')], gets: [COIN, 1n] }]).client)
  await index.sync()
  assert.equal(index.view()!.trades, 0)
})

test('has nothing to show before the first complete read, and picks up where a failed one stopped', async () => {
  const { chain, client } = chainWith([{ block: 4_999_000, gives: [WETH, parseEther('1')], gets: [COIN, 1n] }])
  const index = indexOf(client)
  chain.isDown = true
  await assert.rejects(index.sync())
  assert.equal(index.view(), undefined)
  chain.isDown = false
  await index.sync()
  await index.sync()
  assert.equal(index.view()!.trades, 1)
})

test('forgets trades that are older than the window', async () => {
  const { chain, client } = chainWith([{ block: 4_999_000, gives: [WETH, parseEther('1')], gets: [COIN, 1n] }])
  const index = indexOf(client)
  await index.sync()
  chain.head += 3 * DAY
  await index.sync()
  assert.deepEqual([index.view()!.trades, index.view()!.recent], [0, []])
})
