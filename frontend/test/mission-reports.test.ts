import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isFinal, isFresh } from '../src/app/mission-reports.ts'

const EXPIRES = 1_800_000_000
const BEFORE = EXPIRES - 1_000
const AFTER = EXPIRES + 1_000
const ONCE = { runs: 1, expiresAt: EXPIRES }
const TWICE = { runs: 2, expiresAt: EXPIRES }
const ROUND_TRIP = { runs: 1, expiresAt: EXPIRES, exitHash: `0x${'11'.repeat(32)}` } as const

test('a mission that still works is never final', () => {
  assert.equal(isFinal(TWICE, { status: 'active', runs: 2, readAt: BEFORE }), false)
})

test('the server can’t close a mission whose signature still works', () => {
  for (const status of ['stopped', 'expired', 'invalid', 'gone'] as const) {
    assert.equal(isFinal(TWICE, { status, runs: 1, readAt: BEFORE }), false)
    assert.equal(isFinal(TWICE, { status, runs: 1, readAt: AFTER }), true)
  }
})

test('only news from after the cancellation is the last news', () => {
  const cancelled = { ...ONCE, cancelledAt: BEFORE }
  assert.equal(isFinal(cancelled, { status: 'stopped', runs: 0, readAt: BEFORE - 10 }), false)
  assert.equal(isFinal(cancelled, { status: 'stopped', runs: 0, readAt: BEFORE + 100 }), true)
})

test('a finished mission waits until the chain shows every run', () => {
  assert.equal(isFinal(ONCE, { status: 'done', runs: 0, readAt: BEFORE }), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 1, readAt: BEFORE }), false)
  assert.equal(isFinal(TWICE, { status: 'done', runs: 2, readAt: BEFORE }), true)
})

test('a round trip stays under watch, because its sale covers more than the buy brought in', () => {
  assert.equal(isFinal(ROUND_TRIP, { status: 'done', runs: 1, readAt: BEFORE }), false)
  assert.equal(isFinal(ROUND_TRIP, { status: 'done', runs: 1, readAt: AFTER }), true)
})

test('a mission that is over is looked up once a minute, but not before its last trade shows', () => {
  assert.equal(isFresh(ONCE, { status: 'stopped', runs: 0, readAt: BEFORE }, BEFORE + 10), true)
  assert.equal(isFresh(ONCE, { status: 'stopped', runs: 0, readAt: BEFORE }, BEFORE + 100), false)
  assert.equal(isFresh(ONCE, { status: 'done', runs: 0, readAt: BEFORE }, BEFORE + 10), false)
  assert.equal(isFresh(ONCE, { status: 'active', runs: 0, readAt: BEFORE }, BEFORE + 10), false)
})
