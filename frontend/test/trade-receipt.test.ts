import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, zeroAddress } from 'viem'
import { hashSwap } from '../../backend/src/chain/seaport.ts'
import { toSwap } from '../../backend/src/chain/agent-order.ts'
import { isPledged, pledge, readReceipt, writeReceipt, type TradeReceipt } from '../src/app/trade-receipt.ts'

const OPERATOR = '0x00000000000000000000000000000000000000AA'
const TRADE = `0x${'ab'.repeat(32)}` as const
const trigger = { kind: 'price_below', price: parseEther('0.9') } as const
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
const signed = pledge(order, trigger)
const receipt: TradeReceipt = { operator: OPERATOR, orders: [{ ...signed, trades: [TRADE] }] }

test('the condition is part of what the wallet signs', () => {
  const hashOf = (condition: typeof trigger | { kind: 'price_below'; price: bigint }) => hashSwap(toSwap(pledge(order, condition).order, OPERATOR))
  assert.notEqual(hashOf(trigger), hashOf({ kind: 'price_below', price: parseEther('0.8') }))
})

test('the signed order gives neither the condition nor the secret away', () => {
  assert.notEqual(signed.order.salt, order.salt)
  assert.equal(signed.secret, order.salt)
  assert.notEqual(signed.order.salt, pledge({ ...order, salt: `0x${'08'.repeat(32)}` }, trigger).order.salt)
})

test('an order without a price to wait for is left alone', () => {
  assert.deepEqual(pledge(order, undefined), { order })
})

test('only the condition that was signed fits the order', () => {
  assert.ok(isPledged(signed))
  assert.ok(!isPledged({ ...signed, trigger: { kind: 'price_below', price: trigger.price + 1n } }))
  assert.ok(!isPledged({ ...signed, trigger: { kind: 'price_above', price: trigger.price } }))
  assert.ok(!isPledged({ ...signed, secret: `0x${'08'.repeat(32)}` }))
})

test('both limits of an exit are pledged', () => {
  const exit = { kind: 'price_outside', floor: 5n, target: 9n } as const
  const both = pledge(order, exit)
  assert.ok(isPledged(both))
  assert.ok(!isPledged({ ...both, trigger: { ...exit, target: 10n } }))
})

test('a receipt survives being saved to a file', () => {
  assert.deepEqual(readReceipt(writeReceipt(receipt)), receipt)
})

test('refuses files that are no receipt', () => {
  for (const text of ['', '{}', 'null', writeReceipt(receipt).replace('price_below', 'whenever')]) {
    assert.throws(() => readReceipt(text), /not a trade receipt/)
  }
})
