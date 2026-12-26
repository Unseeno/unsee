import assert from 'node:assert/strict'
import { test } from 'node:test'
import { negotiate } from '../src/demos/negotiation.ts'

test('swaps at the market price when it suits both limits', () => {
  assert.equal(negotiate({ marketPrice: 420, highestBuy: 430, lowestSell: 410 }), true)
  assert.equal(negotiate({ marketPrice: 420, highestBuy: 420, lowestSell: 420 }), true)
})

test('does nothing when the market price is outside either limit', () => {
  assert.equal(negotiate({ marketPrice: 420, highestBuy: 419, lowestSell: 400 }), false)
  assert.equal(negotiate({ marketPrice: 420, highestBuy: 440, lowestSell: 421 }), false)
})
