import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DROPS, runMission, SIGNED_AT, samplePrices } from '../src/demos/mission.ts'

const prices = [1, 0.98, 0.9, 0.84, 0.8]

test('trades at the first price that reaches the trigger', () => {
  const fill = runMission({ dropPercent: 15, spendEth: 0.02 }, prices, 0)
  assert.equal(fill?.index, 3)
})

test('does not trade when the price never falls far enough', () => {
  assert.equal(runMission({ dropPercent: 25, spendEth: 0.02 }, prices, 0), undefined)
})

test('ignores prices from before the rule was signed', () => {
  const fill = runMission({ dropPercent: 5, spendEth: 0.02 }, [0.5, 1, 0.94], 1)
  assert.equal(fill?.index, 2)
})

test('never buys fewer tokens than the signed minimum', () => {
  for (const dropPercent of DROPS) {
    const fill = runMission({ dropPercent, spendEth: 0.02 }, samplePrices(), SIGNED_AT)
    assert.ok(fill, `the sample market reaches a ${dropPercent}% fall`)
    assert.ok(fill.received >= fill.minimum)
  }
})

test('spending more buys more', () => {
  const small = runMission({ dropPercent: 15, spendEth: 0.01 }, prices, 0)!
  const large = runMission({ dropPercent: 15, spendEth: 0.05 }, prices, 0)!
  assert.ok(Math.abs(large.received - small.received * 5) <= 5)
})
