import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeEventTopics, encodeFunctionData, erc20Abi, getAddress, parseEther, toHex, type Address, type Hex } from 'viem'
import { batchAccountAbi } from '../src/chain/abis.ts'
import { SEAPORT, WETH } from '../src/chain/addresses.ts'
import type { InkClient } from '../src/chain/client.ts'
import { encodeSettlement, type Swap } from '../src/chain/seaport.ts'
import { ActivityIndex } from '../src/market/activity.ts'

const OPERATOR: Address = '0x00000000000000000000000000000000000000f1'
const GATE: Address = '0x00000000000000000000000000000000000000f2'
const COIN = getAddress('0x00000000000000000000000000000000000000c1')
const ALICE: Address = '0x00000000000000000000000000000000000a11ce'
const HEAD_TIME = 1_790_000_000
const DAY = 86_400

interface FakeTrade {
  block: number
  user?: Address
  /** The zone of the order, if it isn't the engine. */
  settler?: Address
  /** Who sent the transaction. The engine, unless somebody imitates it. */
  sender?: Address
  gives: [Address, bigint]
  gets: [Address, bigint]
  /** How much of the order is settled. */
  fraction?: [bigint, bigint]
  /** What the pool paid on top of the order's minimum. */
  bonus?: bigint
  /** A log that the order in the transaction doesn't explain, as a hostile token could cause. */
  isStray?: boolean
}

function inputOf({ user = ALICE, settler = OPERATOR, gives, gets, fraction = [1n, 1n], isStray }: FakeTrade): Hex {
  const swap: Swap = {
    offerer: user,
    settler,
    gives: { token: gives[0], amount: gives[1] },
    wants: [{ token: gets[0], amount: gets[1], recipient: user }],
    isDivisible: true,
    deadline: 2n ** 40n,
    counter: 0n,
    salt: '0x01',
  }
  const settlement = encodeSettlement(swap, '0x', OPERATOR, { numerator: fraction[0], denominator: fraction[1] })
  const calls = isStray ? [] : [{ target: SEAPORT, value: 0n, data: settlement }]
  return encodeFunctionData({ abi: batchAccountAbi, functionName: 'executeBatch', args: [calls] })
}

function chainWith(trades: FakeTrade[], head = 5_000_000) {
  const chain = { head, isDown: false, queries: [] as { from: number; to: number; zone: Address[] }[] }
  const client = {
    getBlock: async () => ({ number: BigInt(chain.head), timestamp: BigInt(HEAD_TIME + chain.head - head) }),
    getTransaction: async ({ hash }: { hash: Hex }) => {
      const trade = trades.find(({ block }) => hashOf(block) === hash)!
      return { from: trade.sender ?? OPERATOR, input: inputOf(trade) }
    },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
      const { user = ALICE, gets, fraction = [1n, 1n], bonus = 0n } = trades.find(({ block }) => hashOf(block) === hash)!
      const paid = (to: Address, amount: bigint, token = gets[0], from = OPERATOR) => ({
        address: token,
        topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }),
        data: toHex(amount, { size: 32 }),
      })
      const minimum = (gets[1] * fraction[0]) / fraction[1]
      const roundTrip = [paid(user, 5_000n), paid(OPERATOR, 5_000n, gets[0], user)]
      return { logs: [paid(user, minimum), paid(user, bonus), paid(OPERATOR, 1_000n), paid(user, 1_000n, OPERATOR), ...roundTrip] }
    },
    getLogs: async ({ args, fromBlock, toBlock }: { args: { zone: Address[] }; fromBlock: bigint; toBlock: bigint }) => {
      if (chain.isDown) throw new Error('RPC is down')
      chain.queries.push({ from: Number(fromBlock), to: Number(toBlock), zone: args.zone })
      return trades
        .filter(({ block }) => block >= fromBlock && block <= toBlock)
        .map(({ block }) => ({ blockNumber: BigInt(block), transactionHash: hashOf(block) }))
    },
  } as unknown as InkClient
  return { chain, client }
}

const hashOf = (block: number): Hex => `0x${block.toString(16).padStart(64, '0')}`
const indexOf = (client: InkClient) => new ActivityIndex({ client, operator: OPERATOR, historySeconds: 2 * DAY })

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
      { hash: hashOf(4_999_900), time: HEAD_TIME - 100, side: 'sell', token: COIN, amount: '100', eth: 0.7 },
      { hash: hashOf(4_999_000), time: HEAD_TIME - 1_000, side: 'buy', token: COIN, amount: '100', eth: 0.5 },
    ],
  })
  assert.ok(chain.queries.every(({ zone, from, to }) => zone.join() === OPERATOR && to - from < 10_000))
})

test('ignores orders that only name the engine but were settled by somebody else', async () => {
  const index = indexOf(chainWith([{ block: 4_999_000, sender: ALICE, gives: [WETH, parseEther('900')], gets: [COIN, 1n] }]).client)
  await index.sync()
  assert.equal(index.view()!.trades, 0)
})

test('counts only the part of an order that was settled', async () => {
  const index = indexOf(chainWith([{ block: 4_999_000, gives: [WETH, parseEther('1')], gets: [COIN, 100n], fraction: [1n, 4n] }]).client)
  await index.sync()
  const [trade] = index.view()!.recent
  assert.deepEqual([trade!.eth, trade!.amount], [0.25, '25'])
})

test('shows what arrived in the wallet, which is more than the least the order accepts', async () => {
  const trades: FakeTrade[] = [
    { block: 4_999_000, gives: [WETH, parseEther('1')], gets: [COIN, 100n], bonus: 20n },
    { block: 4_999_001, gives: [COIN, 100n], gets: [WETH, parseEther('1')], bonus: parseEther('0.5') },
  ]
  const index = indexOf(chainWith(trades).client)
  await index.sync()
  assert.deepEqual(index.view()!.recent.map(({ amount, eth }) => [amount, eth]), [['100', 1.5], ['120', 1]])
})

test('ignores orders that something else settled during a trade of the engine', async () => {
  const index = indexOf(chainWith([{ block: 4_999_000, isStray: true, gives: [WETH, parseEther('900')], gets: [COIN, 1n] }]).client)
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

test('counts orders behind our price gate, but not behind any other contract', async () => {
  const gives: [Address, bigint] = [WETH, parseEther('1')]
  const trades: FakeTrade[] = [
    { block: 4_999_000, settler: GATE, gives, gets: [COIN, 100n] },
    { block: 4_999_001, settler: ALICE, gives, gets: [COIN, 100n] },
  ]
  const { chain, client } = chainWith(trades)
  const index = new ActivityIndex({ client, operator: OPERATOR, priceGate: GATE, historySeconds: 2 * DAY })
  await index.sync()
  assert.equal(index.view()!.trades, 1)
  assert.deepEqual(chain.queries[0]!.zone, [OPERATOR, GATE])
})
