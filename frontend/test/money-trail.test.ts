import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Address } from 'viem'
import { followMoney, type Ledger } from '../src/app/money-trail.ts'

const WALLET = '0x00000000000000000000000000000000000000aa'
const EXCHANGE: Address = '0x00000000000000000000000000000000000000e1'
const FRIEND: Address = '0x00000000000000000000000000000000000000f1'
const BLOCKS_PER_DAY = 86_400

interface Payment {
  block: number
  amount: bigint
  /** Missing when a contract paid. */
  by?: Address
  isWrapped?: true
}

/** A chain where `EXCHANGE` sends 900 transactions a day, and everyone else one in ten days. The wallet spends all it has in every move. */
function ledgerOf(payments: Payment[], { head = 3_000_000, moves = [] as number[] } = {}): Ledger & { reads: number } {
  const heldAt = (wrapped: boolean) => async (_: string, block: bigint) => {
    ledger.reads++
    const lastMove = Math.max(-1, ...moves.filter((move) => move <= block))
    const there = payments.filter((payment) => !!payment.isWrapped === wrapped && payment.block <= block && payment.block > lastMove)
    return there.reduce((sum, { amount }) => sum + amount, 0n)
  }
  const ledger = {
    reads: 0,
    head: async () => BigInt(head),
    etherAt: heldAt(false),
    wrappedAt: heldAt(true),
    sentBy: async (address: string, block: bigint) => {
      ledger.reads++
      if (address === WALLET) return moves.filter((move) => move <= block).length
      return Math.floor((Number(block) * (address === EXCHANGE ? 900 : 0.1)) / BLOCKS_PER_DAY)
    },
    payersIn: async (block: bigint) => payments.filter((payment) => payment.block === Number(block)).flatMap(({ by }) => by ?? []),
  }
  return ledger
}

const payersOf = async (...args: Parameters<typeof followMoney>) => (await followMoney(...args)).payers
const addressesOf = async (ledger: Ledger) => (await payersOf(ledger, WALLET, BLOCKS_PER_DAY)).map(({ address }) => address)

test('finds who paid a new wallet, and how much else that sender does', async () => {
  const [payer, ...others] = await payersOf(ledgerOf([{ block: 2_999_990, amount: 5n, by: EXCHANGE }]), WALLET, BLOCKS_PER_DAY)
  assert.deepEqual(others, [])
  assert.equal(payer!.address, EXCHANGE)
  assert.equal(payer!.sentToday, 900)
})

test('finds every payment before the first move, without reading every block', async () => {
  const ledger = ledgerOf([{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_900_000, amount: 7n, by: FRIEND }])
  const payers = await payersOf(ledger, WALLET, BLOCKS_PER_DAY)
  assert.deepEqual(payers.map(({ address }) => address), [EXCHANGE, FRIEND])
  assert.ok(ledger.reads < 400, `${ledger.reads} reads`)
})

test('money that comes in after the wallet moved is followed as well', async () => {
  const payments = [{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_700_000, amount: 3n, by: FRIEND }]
  const reads = ledgerOf(payments, { moves: [2_600_000] })
  assert.deepEqual(await addressesOf(reads), [EXCHANGE, FRIEND])
  assert.ok(reads.reads < 600, `${reads.reads} reads`)
})

test('WETH that comes in after the wallet moved is followed too', async () => {
  const payments = [{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_700_000, amount: 3n, by: FRIEND, isWrapped: true as const }]
  assert.deepEqual(await addressesOf(ledgerOf(payments, { moves: [2_600_000] })), [EXCHANGE, FRIEND])
})

test('a payment in the same block as a move isn’t missed', async () => {
  const payments = [{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_600_000, amount: 3n, by: FRIEND }]
  assert.deepEqual(await addressesOf(ledgerOf(payments, { moves: [2_600_000] })), [EXCHANGE, FRIEND])
})

test('says so when there are more payments than it follows', async () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ block: 2_900_000 + index * 1_000, amount: 1n, by: EXCHANGE }))
  const payers = await payersOf(ledgerOf(many), WALLET, BLOCKS_PER_DAY)
  assert.equal(payers.some(({ isUnseen }) => isUnseen), true)
  const busy = ledgerOf([{ block: 2_500_000, amount: 5n, by: EXCHANGE }], { moves: Array.from({ length: 40 }, (_, index) => 2_600_000 + index * 5_000) })
  assert.equal((await payersOf(busy, WALLET, BLOCKS_PER_DAY)).some(({ isUnseen }) => isUnseen), true)
})

test('a payment out of a contract has no sender', async () => {
  assert.deepEqual(await payersOf(ledgerOf([{ block: 2_999_000, amount: 5n }]), WALLET, BLOCKS_PER_DAY), [{}])
})

test('the same sender counts once', async () => {
  const twice = ledgerOf([{ block: 2_999_000, amount: 5n, by: FRIEND }, { block: 2_999_500, amount: 5n, by: FRIEND }])
  assert.equal((await payersOf(twice, WALLET, BLOCKS_PER_DAY)).length, 1)
})

test('an empty wallet has no payers', async () => {
  assert.deepEqual(await payersOf(ledgerOf([]), WALLET, BLOCKS_PER_DAY), [])
})

test('a wallet whose past goes too far back has payers this test can’t see', async () => {
  const old = ledgerOf([{ block: 5, amount: 5n, by: FRIEND }], { head: 30_000_000 })
  assert.deepEqual(await payersOf(old, WALLET, BLOCKS_PER_DAY), [{ isUnseen: true }])
})

test('knows when each payment came in, and how much it was', async () => {
  const ledger = ledgerOf([{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_700_000, amount: 3n, by: FRIEND }], { moves: [2_600_000] })
  assert.deepEqual((await followMoney(ledger, WALLET, BLOCKS_PER_DAY)).payments, [{ amount: 5n, age: 500_000 }, { amount: 3n, age: 300_000 }])
})
