import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, zeroAddress } from 'viem'
import { pledge } from '../../backend/src/agent/pledge.ts'
import { readReceipt, requireEngine, writeReceipt, type TradeReceipt } from '../src/app/trade-receipt.ts'

const OPERATOR = '0x00000000000000000000000000000000000000AA'
const TRADE = `0x${'ab'.repeat(32)}` as const
const order = {
  account: '0x00000000000000000000000000000000000000bb',
  poolKey: { currency0: zeroAddress, currency1: '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', fee: 3_000, tickSpacing: 60, hooks: zeroAddress },
  zeroForOne: false,
  amountIn: parseEther('100'),
  minAmountOut: parseEther('80'),
  units: 1,
  deadline: 1_900_000_000n,
  counter: 0n,
  salt: `0x${'07'.repeat(32)}`,
} as const
const stop = pledge(order, { kind: 'price_below', price: parseEther('0.9') })
const receipt: TradeReceipt = { operator: OPERATOR, orders: [{ ...stop, trades: [TRADE] }] }

test('a receipt survives being saved to a file', () => {
  const both: TradeReceipt = { operator: OPERATOR, orders: [{ ...pledge(order, { kind: 'schedule' }), trades: [TRADE] }, ...receipt.orders] }
  for (const written of [receipt, both]) assert.deepEqual(readReceipt(writeReceipt(written)), written)
})

test('refuses files that are no receipt', () => {
  for (const text of ['', '{}', 'null', writeReceipt(receipt).replace('price_below', 'whenever')]) {
    assert.throws(() => readReceipt(text), /not a trade receipt/)
  }
})

test('a condition can be neither changed nor left out', () => {
  const edited = (change: (order: Record<string, unknown>) => void) => {
    const file = JSON.parse(writeReceipt(receipt))
    change(file.orders[0])
    return JSON.stringify(file)
  }
  assert.throws(() => readReceipt(edited((order) => (order.trigger = { kind: 'price_below', price: '1' }))), /not the one that was signed/)
  assert.throws(() => readReceipt(edited((order) => (order.trigger = { kind: 'schedule' }))), /not the one that was signed/)
  assert.throws(() => readReceipt(edited((order) => delete order.trigger)), /not a trade receipt/)
  assert.throws(() => readReceipt(edited((order) => delete order.secret)), /not a trade receipt/)
})

test('only a complete receipt of our own engine says anything about us', () => {
  assert.doesNotThrow(() => requireEngine(receipt, OPERATOR, undefined))
  assert.throws(() => requireEngine(receipt, order.account, undefined), /another wallet than our engine/)
  assert.throws(() => requireEngine({ operator: OPERATOR, orders: [{ ...stop, trades: [] }] }, OPERATOR, undefined), /without the buy before it/)
})

test('a guarded receipt only counts behind our own contract', () => {
  const gate = { address: order.account, sqrtPriceAtMost: 0n, sqrtPriceAtLeast: 9n, afterBlock: 1n, afterOrder: TRADE, secret: TRADE }
  const guarded = readReceipt(writeReceipt({ operator: OPERATOR, orders: [{ ...stop, order: { ...stop.order, gate }, trades: [TRADE] }] }))
  assert.doesNotThrow(() => requireEngine(guarded, OPERATOR, order.account))
  for (const ours of [OPERATOR, undefined] as const) assert.throws(() => requireEngine(guarded, OPERATOR, ours), /contract that isn’t ours/)
})
