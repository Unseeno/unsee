import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MarketView } from '../src/agent/market-view.ts'
import { describeSituation, parseDecision, type Situation } from '../src/agent/mind.ts'

const view: MarketView = {
  price: 96,
  change: { quarter: -1, hour: -4, fourHours: undefined, day: undefined },
  dayLow: 95,
  dayHigh: 104,
  hourlySwing: 2.5,
  stretch: { now: -1.4, low: 97.2, high: 103.1, turn: 'up' },
  volume: { lastHour: 3, usualHour: 1 },
  pressure: { minutes: 12, buyEth: 1, sellEth: 2, largestShare: 40 },
  hourly: [100, 98, 96],
  recent: [97, 96],
}
const situation: Situation = {
  side: 'buy',
  brief: 'Buy the dip, never chase.',
  partsLeft: 3,
  parts: 4,
  hoursLeft: 10.5,
  hours: 21,
  worstPrice: 110,
  view,
  notes: ['Sellers are slowing down'],
}
const answer = (changes = {}) =>
  JSON.stringify({ requirements: [], joined_by: 'and', reason: 'Selling has dried up.', note: 'Bought near the low', action: 'trade', look_again_minutes: 30, wake_below: null, wake_above: 105, ...changes })

test('tells the model everything it may use, and nothing it could mistake for an order', () => {
  const text = describeSituation(situation)
  for (const part of ['Buy the dip, never chase.', '3 of 4', '10.5 hours', '110', 'Sellers are slowing down', '-1.4', '97.2', 'share of part 3 of 4', '5.3 more hours']) assert.ok(text.includes(part), part)
  assert.ok(!/undefined|NaN|null/.test(text), text)
})

test('points out a turning price only to the side it helps', () => {
  assert.match(describeSituation(situation), /Signal: buy now/)
  assert.match(describeSituation({ ...situation, side: 'sell' }), /Signal: none/)
})

test('asks for English, whatever language the user writes in', () => {
  assert.match(describeSituation({ ...situation, brief: 'Beli pas turun.' }), /"reason" and "note" in English, whatever language the user's instructions are in\.$/)
})

test('reads a decision, also from inside other text', () => {
  const expected = { action: 'trade', reason: 'Selling has dried up.', note: 'Bought near the low', lookAgainMinutes: 30, wakeBelow: undefined, wakeAbove: 105, isForbidden: false }
  assert.deepEqual(parseDecision(answer()), expected)
  assert.deepEqual(parseDecision(`<think>{"action":"wait"}</think>\n\`\`\`json\n${answer()}\n\`\`\``), expected)
})

test('refuses to trade while a condition of the user does not hold, whatever the model wants', () => {
  const cheap = { words: 'only below 95', now: '93.2', holds: true }
  const buyers = { words: 'buyers outweigh sellers', now: '0.4 ETH bought, 3 ETH sold', holds: false }
  const { action, isForbidden } = parseDecision(answer({ action: 'trade', requirements: [cheap, buyers] }))
  assert.deepEqual({ action, isForbidden }, { action: 'wait', isForbidden: true })
  assert.equal(parseDecision(answer({ requirements: [cheap] })).action, 'trade')
})

test('of requirements joined by "or", one is enough', () => {
  const holds = { words: 'under 95', now: '93.2', holds: true }
  const fails = { words: 'more than 50 ETH of volume', now: '3 ETH', holds: false }
  assert.equal(parseDecision(answer({ requirements: [holds, fails], joined_by: 'or' })).action, 'trade')
  assert.equal(parseDecision(answer({ requirements: [fails, fails], joined_by: 'or' })).isForbidden, true)
  assert.equal(parseDecision(answer({ requirements: [], joined_by: 'or' })).isForbidden, false)
})

test('an answer that skips the requirements is no decision', () => {
  for (const missing of [{ requirements: undefined }, { joined_by: undefined }]) {
    assert.throws(() => parseDecision(answer(missing)), { message: 'The model gave no clear decision' })
  }
})

test('tells the time that has passed apart from the time that is left', () => {
  assert.match(describeSituation({ ...situation, hours: 24, hoursLeft: 22.3 }), /1\.7 hours have passed since the start, 22\.3 hours are left\./)
})

test('works out how far the price is from the high and the low of the day', () => {
  assert.match(describeSituation(situation), /Now 7\.7% below the high and 1\.1% above the low\./)
})

test('keeps waiting times within bounds and texts short', () => {
  assert.equal(parseDecision(answer({ look_again_minutes: 0 })).lookAgainMinutes, 5)
  assert.equal(parseDecision(answer({ look_again_minutes: 9_999 })).lookAgainMinutes, 240)
  assert.equal(parseDecision(answer({ reason: 'x'.repeat(2_000) })).reason.length, 400)
})

test('anything unclear is no decision, so it can never become a trade', () => {
  for (const text of ['', 'Trade now!', '{"action":"trade"', answer({ action: 'sell everything' }), answer({ reason: '' })]) {
    assert.throws(() => parseDecision(text), { message: 'The model gave no clear decision' }, text)
  }
})
