import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currentShare, earliestTrade, isOverdue, type Pace } from '../src/agent/pace.ts'

const HOUR = 3_600
/** Four parts, three hours each. */
const pace: Pace = { start: 1_000, end: 1_000 + 12 * HOUR, parts: 4 }
const at = (hours: number) => 1_000 + hours * HOUR

test('gives every part an equal share of the time', () => {
  assert.deepEqual(currentShare(pace, at(0)), { part: 1, endsAt: at(3) })
  assert.deepEqual(currentShare(pace, at(2.9)), { part: 1, endsAt: at(3) })
  assert.deepEqual(currentShare(pace, at(3)), { part: 2, endsAt: at(6) })
  assert.deepEqual(currentShare(pace, at(12)), { part: 4, endsAt: at(12) })
})

test('a part is overdue shortly before its share ends', () => {
  assert.equal(isOverdue(pace, 0, at(2.5)), false)
  assert.equal(isOverdue(pace, 0, at(2.9)), true)
  assert.equal(isOverdue(pace, 1, at(2.9)), false)
  assert.equal(isOverdue(pace, 1, at(6.5)), true)
  assert.equal(isOverdue(pace, 3, at(11.9)), true)
})

test('one part may trade before its share begins, but not two', () => {
  assert.equal(earliestTrade(pace, 0), at(0))
  assert.equal(earliestTrade(pace, 1), at(0))
  assert.equal(earliestTrade(pace, 2), at(3))
  assert.equal(earliestTrade(pace, 3), at(6))
})
