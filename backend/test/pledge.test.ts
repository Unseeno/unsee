import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, zeroAddress, type Hex } from 'viem'
import { isPledged, pledge } from '../src/agent/pledge.ts'
import { parseRule, serializeRule, type AgentRule, type PriceTrigger } from '../src/agent/rule.ts'
import { toSwap, type AgentOrder } from '../src/chain/agent-order.ts'
import { hashSwap } from '../src/chain/seaport.ts'

const bytes32 = (byte: string): Hex => `0x${byte.repeat(32)}`
const stop: PriceTrigger = { kind: 'price_below', price: parseEther('0.9') }
const order: AgentOrder = {
  account: '0x00000000000000000000000000000000000000bb',
  poolKey: { currency0: zeroAddress, currency1: '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', fee: 3_000, tickSpacing: 60, hooks: zeroAddress },
  zeroForOne: false,
  amountIn: parseEther('100'),
  minAmountOut: parseEther('80'),
  units: 1,
  deadline: 1_900_000_000n,
  counter: 0n,
  salt: bytes32('07'),
}
const signed = pledge(order, stop)
const terms = { signature: '0x00', runs: 1, interval: 0, tableSeconds: 0 } as const
const rule: AgentRule = { ...signed, ...terms }

test('the condition is part of what the wallet signs', () => {
  const hashOf = (trigger: PriceTrigger) => hashSwap(toSwap(pledge(order, trigger).order, zeroAddress))
  assert.notEqual(hashOf(stop), hashOf({ kind: 'price_below', price: parseEther('0.8') }))
})

test('the signed order gives neither the condition nor the secret away', () => {
  assert.equal(signed.secret, order.salt)
  assert.notEqual(signed.order.salt, order.salt)
  assert.notEqual(signed.order.salt, pledge({ ...order, salt: bytes32('08') }, stop).order.salt)
})

test('only the condition that was signed fits the order', () => {
  const exit: PriceTrigger = { kind: 'price_outside', floor: 5n, target: 9n }
  const both = pledge(order, exit)
  assert.ok(isPledged(signed) && isPledged(both) && isPledged(pledge(order, { kind: 'schedule' })))
  assert.ok(!isPledged({ ...signed, trigger: { kind: 'price_below', price: stop.price + 1n } }))
  assert.ok(!isPledged({ ...signed, trigger: { kind: 'price_above', price: stop.price } }))
  assert.ok(!isPledged({ ...signed, trigger: { kind: 'schedule' } }))
  assert.ok(!isPledged({ ...signed, secret: bytes32('08') }))
  assert.ok(!isPledged({ ...both, trigger: { ...exit, target: 10n } }))
})

test('the engine takes a rule whose condition was signed', () => {
  assert.deepEqual(parseRule(serializeRule(rule)), rule)
})

test('the engine refuses a rule that differs from the signed condition, so nobody can frame it', () => {
  assert.throws(() => parseRule(serializeRule({ ...rule, trigger: { kind: 'schedule' } })), { code: 'INVALID_RULE' })
  assert.throws(() => parseRule(serializeRule({ ...rule, order })), { code: 'INVALID_RULE' })
  assert.throws(() => parseRule(serializeRule({ ...rule, secret: undefined as unknown as Hex })), { code: 'INVALID_RULE' })
})

test('the same goes for the sale of a round trip', () => {
  const buy = { ...pledge({ ...order, zeroForOne: true }, { kind: 'schedule' }), ...terms }
  const sale = { ...signed, signature: '0x00' } as const
  assert.ok(parseRule(serializeRule({ ...buy, exit: sale })).exit)
  assert.throws(() => parseRule(serializeRule({ ...buy, exit: { ...sale, trigger: { ...stop, price: 1n } } })), { code: 'INVALID_RULE' })
})
