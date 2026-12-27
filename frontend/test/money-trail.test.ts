import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findPayers, type Ledger } from '../src/app/money-trail.ts'

const WALLET = '0x00000000000000000000000000000000000000aa'
const EXCHANGE = '0x00000000000000000000000000000000000000e1'
const FRIEND = '0x00000000000000000000000000000000000000f1'
const BLOCKS_PER_DAY = 86_400

interface Payment {
  block: number
  amount: bigint
  /** Missing when a contract paid. */
  by?: `0x${string}`
}

/** A chain where `EXCHANGE` sends 900 transactions a day, and everyone else one in ten days. */
function ledgerOf(payments: Payment[], { head = 3_000_000, firstMove = Infinity } = {}): Ledger & { reads: number } {
  const ledger = {
    reads: 0,
    head: async () => BigInt(head),
    balanceAt: async (_: string, block: bigint) => {
      ledger.reads++
      if (block >= firstMove) return 1n
      return payments.filter((payment) => payment.block <= block).reduce((sum, { amount }) => sum + amount, 0n)
    },
    sentBy: async (address: string, block: bigint) => {
      ledger.reads++
      if (address === WALLET) return block >= firstMove ? 1 : 0
      return Math.floor((Number(block) * (address === EXCHANGE ? 900 : 0.1)) / BLOCKS_PER_DAY)
    },
    payersIn: async (block: bigint) => payments.filter((payment) => payment.block === Number(block)).flatMap(({ by }) => by ?? []),
  }
  return ledger
}

test('finds who paid a new wallet, and how much else that sender does', async () => {
  const [payer, ...others] = (await findPayers(ledgerOf([{ block: 2_999_990, amount: 5n, by: EXCHANGE }]), WALLET, BLOCKS_PER_DAY))!
  assert.deepEqual(others, [])
  assert.equal(payer!.address, EXCHANGE)
  assert.equal(payer!.sentToday, 900)
})

test('finds every payment before the first move, without reading every block', async () => {
  const ledger = ledgerOf([{ block: 2_500_000, amount: 5n, by: EXCHANGE }, { block: 2_900_000, amount: 7n, by: FRIEND }])
  const payers = await findPayers(ledger, WALLET, BLOCKS_PER_DAY)
  assert.deepEqual(payers!.map(({ address }) => address), [EXCHANGE, FRIEND])
  assert.ok(ledger.reads < 400, `${ledger.reads} reads`)
})

test('money that arrives after the first move doesn’t confuse the search', async () => {
  const ledger = ledgerOf([{ block: 2_500_000, amount: 5n, by: FRIEND }], { firstMove: 2_600_000 })
  assert.deepEqual((await findPayers(ledger, WALLET, BLOCKS_PER_DAY))!.map(({ address }) => address), [FRIEND])
})

test('a payment out of a contract has no sender', async () => {
  assert.deepEqual(await findPayers(ledgerOf([{ block: 2_999_000, amount: 5n }]), WALLET, BLOCKS_PER_DAY), [{}])
})

test('the same sender counts once', async () => {
  const twice = ledgerOf([{ block: 2_999_000, amount: 5n, by: FRIEND }, { block: 2_999_500, amount: 5n, by: FRIEND }])
  assert.equal((await findPayers(twice, WALLET, BLOCKS_PER_DAY))!.length, 1)
})

test('an empty wallet has no payers', async () => {
  assert.deepEqual(await findPayers(ledgerOf([]), WALLET, BLOCKS_PER_DAY), [])
})

test('a wallet whose past goes too far back stays without an answer', async () => {
  assert.equal(await findPayers(ledgerOf([{ block: 5, amount: 5n, by: FRIEND }], { head: 30_000_000 }), WALLET, BLOCKS_PER_DAY), undefined)
})
