import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pledge } from '../../backend/src/agent/pledge.ts'
import { parseEther, parseGwei, zeroAddress, zeroHash, type Address } from 'viem'
import { parseRule, serializeRule } from '../../backend/src/agent/rule.ts'
import { FINE_UNITS, type AgentOrder } from '../../backend/src/chain/agent-order.ts'
import { composeExit, composeMission, conditionAt, deskLimit, exitFrom, guard, isTiny, leastTradeAt, totalOf, type MissionDraft } from '../src/app/order.ts'

const TOKEN: Address = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258'
const NOW = 1_800_000_000
const DIARY_KEY = `0x${'ab'.repeat(32)}` as const

const draft = (changes: Partial<MissionDraft> = {}): MissionDraft => ({
  side: 'buy',
  amount: parseEther('0.1'),
  trigger: { kind: 'falls', price: parseEther('0.00085') },
  tolerancePercent: 10,
  runs: 1,
  everyHours: 24,
  tableMinutes: 0,
  days: 7,
  ...changes,
})
const market = {
  account: '0x1111111111111111111111111111111111111111' as Address,
  poolKey: { currency0: zeroAddress, currency1: TOKEN, fee: 0, tickSpacing: 60, hooks: zeroAddress },
  price: parseEther('0.001'),
  decimals: 18,
  counter: 3n,
  now: NOW,
}
const compose = (changes: Partial<MissionDraft> = {}, conditions: Partial<typeof market> = {}) =>
  composeMission(draft(changes), { ...market, ...conditions }, DIARY_KEY)

/** Rounding to whole units may only move an amount by a hair. */
function assertClose(actual: bigint, expected: bigint) {
  const difference = actual > expected ? actual - expected : expected - actual
  assert.ok(difference * 1_000n <= expected, `${actual} is too far from ${expected}`)
}

function assertDivisible({ amountIn, minAmountOut, units }: AgentOrder) {
  assert.deepEqual([amountIn % BigInt(units), minAmountOut % BigInt(units)], [0n, 0n])
}

test('a buy waits for the lower price and signs the least it accepts there', () => {
  const { trigger, order, tableSeconds } = compose()
  assert.deepEqual(trigger, { kind: 'price_below', price: parseEther('0.00085') })
  assert.equal(order.zeroForOne, true)
  assert.equal(order.amountIn, parseEther('0.1'))
  // 0.1 ETH at 0.00085 buys 117.647 tokens, and 10% less is still fine.
  const least = (parseEther('0.1') * 10n ** 18n * 90n) / (parseEther('0.00085') * 100n)
  assertClose(order.minAmountOut, least)
  assert.ok(order.minAmountOut >= least, 'rounding never lowers the limit')
  assert.equal(order.units, FINE_UNITS)
  assert.equal(order.deadline, BigInt(NOW + 7 * 86_400))
  assert.equal(order.counter, 3n)
  assert.equal(tableSeconds, 0)
})

test('a sell above the market asks for ETH at that price', () => {
  const { trigger, order } = compose({ side: 'sell', amount: parseEther('200'), trigger: { kind: 'rises', price: parseEther('0.0015') } })
  assert.deepEqual(trigger, { kind: 'price_above', price: parseEther('0.0015') })
  assert.equal(order.zeroForOne, false)
  assert.equal(order.minAmountOut, parseEther('0.27'))
})

test('an order without a price condition is measured against the price of today', () => {
  const { trigger, order } = compose({ trigger: { kind: 'now' } })
  assert.deepEqual(trigger, { kind: 'schedule' })
  assert.equal(order.minAmountOut, parseEther('90'))
})

test('a repeated order signs the total, spaces its runs and never sits at the table', () => {
  const { order, runs, interval, tableSeconds } = compose({ trigger: { kind: 'repeats' }, runs: 3, everyHours: 12, tableMinutes: 60 })
  assert.deepEqual([order.units, runs, interval, tableSeconds], [3, 3, 12 * 3_600, 0])
  assert.equal(order.amountIn, parseEther('0.3'))
  assertClose(order.minAmountOut, parseEther('270'))
})

test('only repeated orders run more than once', () => {
  const { runs, interval, tableSeconds } = compose({ runs: 5, tableMinutes: 60 })
  assert.deepEqual([runs, interval, tableSeconds], [1, 0, 3_600])
})

test('any amount becomes an order that Seaport can split, and never more than was typed', () => {
  const amount = 123_456_789_012_345_678n
  const { order } = compose({ amount })
  assertDivisible(order)
  assert.ok(order.amountIn <= amount)
  assertClose(order.amountIn, amount)
})

test('amounts too small to split finely stay whole', () => {
  // Three tokens without decimals.
  const { order } = compose({ side: 'sell', amount: 3n, trigger: { kind: 'now' } }, { decimals: 0 })
  assert.deepEqual([order.amountIn, order.units], [3n, 1])
})

test('every order gets its own salt', () => {
  assert.notEqual(compose().order.salt, compose().order.salt)
})

test('a price below the current one is waited for from above, and the other way round', () => {
  assert.deepEqual(conditionAt(900n, 1_000n), { kind: 'falls', price: 900n })
  assert.deepEqual(conditionAt(1_100n, 1_000n), { kind: 'rises', price: 1_100n })
})

test('an AI gets the words, the parts and a pause between them', () => {
  const judged = draft({ amount: parseEther('0.025'), trigger: { kind: 'judged', brief: 'Buy the dip.' }, tolerancePercent: 20, runs: 4, tableMinutes: 10 })
  const mission = composeMission(judged, market, DIARY_KEY)
  assert.deepEqual(mission.trigger, { kind: 'judgment', brief: 'Buy the dip.', diaryKey: DIARY_KEY })
  assert.deepEqual([mission.order.units, mission.runs, mission.interval, mission.tableSeconds], [4, 4, 300, 0])
  // Never worse than 20% from the price on the screen, whatever the AI thinks.
  assert.equal(mission.order.minAmountOut, parseEther('80'))
  assert.equal(totalOf(judged), parseEther('0.1'))
  // The engine must accept what the app writes.
  assert.ok(parseRule(serializeRule({ ...mission, signature: '0xab' })))
})

test('a round trip sells at a target or a floor, measured from the price it buys at', () => {
  const bought = parseEther('0.001')
  assert.deepEqual(exitFrom(bought, 50, 20), { kind: 'price_outside', floor: parseEther('0.0008'), target: parseEther('0.0015') })
  assert.deepEqual(exitFrom(bought, 50, 0), { kind: 'price_above', price: parseEther('0.0015') })
  assert.deepEqual(exitFrom(bought, 0, 20), { kind: 'price_below', price: parseEther('0.0008') })
  assert.equal(exitFrom(bought, 0, 0), undefined)
})

test('an exit covers more than the buy should bring, and may sell well below the floor, but not for nothing', () => {
  const mission = compose({ trigger: { kind: 'now' } })
  const lowestRate = ({ amountIn, minAmountOut }: AgentOrder) => Number(minAmountOut) / Number(amountIn)

  const guarded = composeExit(exitFrom(market.price, 50, 20)!, mission.order, 18, 10)
  assert.deepEqual([guarded.zeroForOne, guarded.units], [false, FINE_UNITS])
  assertDivisible(guarded)
  assert.notEqual(guarded.salt, mission.order.salt)
  // The buy expects 100 tokens. A better price brings more, and those must be for sale as well.
  assert.ok(guarded.amountIn >= parseEther('300'))
  // 30% below the floor of 0.0008.
  assert.ok(Math.abs(lowestRate(guarded) - 0.00056) < 1e-7)
  // Without a floor the usual tolerance counts from the target.
  assert.ok(Math.abs(lowestRate(composeExit(exitFrom(market.price, 50, 0)!, mission.order, 18, 10)) - 0.00135) < 1e-7)

  const exit = { ...pledge(guarded, exitFrom(market.price, 50, 20)!), signature: '0xab' as const }
  assert.ok(parseRule(serializeRule({ ...mission, signature: '0xab', exit })))
})

test('only repeated missions spend more than once', () => {
  assert.equal(totalOf(draft({ runs: 5 })), parseEther('0.1'))
  assert.equal(totalOf(draft({ runs: 5, trigger: { kind: 'repeats' } })), parseEther('0.5'))
})

test('each run of a repeated mission has to fit into what the desk can lend', () => {
  const funds = parseEther('0.1')
  const repeated = { runs: 5, trigger: { kind: 'repeats' } } as const
  assert.equal(deskLimit(draft({ ...repeated, amount: parseEther('0.1') }), market.price, 18, funds), undefined)
  assert.equal(deskLimit(draft({ ...repeated, amount: parseEther('0.11') }), market.price, 18, funds), funds)
  assert.equal(deskLimit(draft({ ...repeated, side: 'sell', amount: parseEther('101') }), market.price, 18, funds), funds)
  assert.equal(deskLimit(draft({ ...repeated, side: 'sell', amount: parseEther('99') }), market.price, 18, funds), undefined)
})

test('a single order may be twenty times as big, because it trades in parts', () => {
  const funds = parseEther('0.1')
  assert.equal(deskLimit(draft({ amount: parseEther('2') }), market.price, 18, funds), undefined)
  assert.equal(deskLimit(draft({ amount: parseEther('2.1') }), market.price, 18, funds), parseEther('2'))
})

test('a trade the network fee could eat into counts as tiny, on either side', () => {
  const least = parseEther('0.0001')
  assert.equal(isTiny(draft({ amount: parseEther('0.00005') }), market.price, 18, least), true)
  assert.equal(isTiny(draft({ amount: parseEther('0.0001') }), market.price, 18, least), false)
  assert.equal(isTiny(draft({ side: 'sell', amount: parseEther('0.05') }), market.price, 18, least), true)
  assert.equal(isTiny(draft({ side: 'sell', amount: parseEther('1') }), market.price, 18, least), false)
})

test('the smallest trade that need not wait follows the price of gas', () => {
  // On 27 December 2026 the engine held 0.000203 ETH back at 0.0062 gwei, and traded it at 0.00576 gwei.
  const held = parseEther('0.000203')
  assert.ok(leastTradeAt(parseGwei('0.0062')) > held)
  assert.ok(leastTradeAt(parseGwei('0.00575')) <= held)
})

test('a guarded order keeps its terms and its pledge, and signs the price for the contract', () => {
  const falls = draft({ trigger: { kind: 'falls', price: parseEther('0.001') } })
  const plain = composeMission(falls, market, DIARY_KEY)
  const terms = { address: TOKEN, afterBlock: 7n, afterOrder: zeroHash } as const
  const guarded = guard(plain, terms, 18)
  const { gate, ...rest } = guarded.order
  assert.deepEqual({ ...guarded, order: rest }, plain)
  assert.deepEqual([gate!.address, gate!.afterBlock, gate!.afterOrder], [TOKEN, 7n, zeroHash])
  assert.ok(gate!.sqrtPriceAtLeast > 0n)
  assert.notEqual(guard(plain, terms, 18).order.gate!.secret, gate!.secret)
  assert.ok(parseRule(serializeRule({ ...guarded, signature: '0xab' })))

  const now = composeMission(draft({ trigger: { kind: 'now' } }), market, DIARY_KEY)
  assert.equal(guard(now, terms, 18), now)
})
