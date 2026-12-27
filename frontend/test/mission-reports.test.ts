import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isFinal } from '../src/app/mission-reports.ts'

const EXPIRES = 1_800_000_000
const BEFORE = EXPIRES - 1_000
const AFTER = EXPIRES + 1_000
const ONCE = { runs: 1, expiresAt: EXPIRES }
const TWICE = { runs: 2, expiresAt: EXPIRES }
const ROUND_TRIP = { runs: 1, expiresAt: EXPIRES, exitHash: `0x${'11'.repeat(32)}` } as const

test('a mission that still works is never final', () => {
  assert.equal(isFinal(TWICE, { status: 'active', runs: 2, spent: 10n, received: 5n }, BEFORE), false)
})

test('the server can’t close a mission whose signature still works', () => {
  for (const status of ['stopped', 'expired', 'invalid', 'gone'] as const) {
    assert.equal(isFinal(TWICE, { status, runs: 1, spent: 5n, received: 2n }, BEFORE), false)
    assert.equal(isFinal(TWICE, { status, runs: 1, spent: 5n, received: 2n }, AFTER), true)
  }
})

test('a mission cancelled on the chain is final at once', () => {
  assert.equal(isFinal({ ...ONCE, isCancelled: true }, { status: 'stopped', runs: 0 }, BEFORE), true)
})

test('a finished mission waits until the chain shows every run', () => {
  assert.equal(isFinal(ONCE, { status: 'done', runs: 0 }, BEFORE), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 1, spent: 5n, received: 2n }, BEFORE), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 2, spent: 10n, received: 4n }, BEFORE), true)
})

test('a finished round trip waits until the chain shows the sale', () => {
  const bought = { status: 'done', runs: 1, spent: 10n, received: 1_000n } as const
  assert.equal(isFinal(ROUND_TRIP, bought, BEFORE), false)
  assert.equal(isFinal(ROUND_TRIP, { ...bought, sale: { sold: 400n, returned: 4n } }, BEFORE), false)
  assert.equal(isFinal(ROUND_TRIP, { ...bought, sale: { sold: 995n, returned: 11n } }, BEFORE), true)
})
