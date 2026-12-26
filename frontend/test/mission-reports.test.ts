import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isFinal } from '../src/app/mission-reports.ts'

const ONCE = { runs: 1 }
const TWICE = { runs: 2 }
const ROUND_TRIP = { runs: 1, exitHash: `0x${'11'.repeat(32)}` } as const

test('a mission that still works is never final', () => {
  assert.equal(isFinal(TWICE, { status: 'active', runs: 2, spent: 10n, received: 5n }), false)
})

test('a mission that ended early is final with whatever it traded', () => {
  assert.equal(isFinal(TWICE, { status: 'stopped', runs: 1, spent: 5n, received: 2n }), true)
  assert.equal(isFinal(ONCE, { status: 'expired', runs: 0 }), true)
})

test('a finished mission waits until the chain shows every run', () => {
  assert.equal(isFinal(ONCE, { status: 'done', runs: 0 }), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 1, spent: 5n, received: 2n }), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 2, spent: 10n, received: 4n }), true)
})

test('a finished round trip waits until the chain shows the sale', () => {
  const bought = { status: 'done', runs: 1, spent: 10n, received: 1_000n } as const
  assert.equal(isFinal(ROUND_TRIP, bought), false)
  assert.equal(isFinal(ROUND_TRIP, { ...bought, sale: { sold: 400n, returned: 4n } }), false)
  assert.equal(isFinal(ROUND_TRIP, { ...bought, sale: { sold: 995n, returned: 11n } }), true)
})
