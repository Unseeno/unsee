import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther } from 'viem'
import type { MissionDraft } from '../src/app/order.ts'
import { GAS_RESERVE } from '../src/app/commitments.ts'
import { asksForMoney, amountFrom, departureOf, leastShare, momentsFor, pauseUntil, splitAmount, spreadOut, stillToSend } from '../src/app/new-wallets.ts'

const DRAFT: MissionDraft = { side: 'buy', amount: 100n, trigger: { kind: 'now' }, tolerancePercent: 10, runs: 1, everyHours: 24, tableMinutes: 0, days: 7 }
const TOTAL = parseEther('0.01')

test('the shares of a split add up to the whole', () => {
  for (const count of [1, 2, 3, 5]) {
    const shares = splitAmount(TOTAL, count)
    assert.equal(shares.length, count)
    assert.equal(shares.reduce((sum, share) => sum + share, 0n), TOTAL)
  }
})

test('the shares differ, so equal amounts don’t give them away', () => {
  const rolls = [0.1, 0.9, 0.4]
  const shares = splitAmount(TOTAL, 3, () => rolls.shift()!)
  assert.equal(new Set(shares).size, 3)
})

test('no share is smaller than the least one that was announced', () => {
  for (const unlucky of [0, 1, 2]) {
    const rolls = [1, 1, 1].map((roll, index) => (index === unlucky ? 0 : roll))
    const shares = splitAmount(TOTAL, 3, () => rolls.shift()!)
    assert.ok(shares.every((share) => share >= leastShare(TOTAL, 3)))
  }
})

test('shares are short enough to type into an exchange', () => {
  for (const share of splitAmount(TOTAL, 5)) assert.equal(share % parseEther('0.000001'), 0n)
})

test('an empty wallet needs its share and something for the network', () => {
  assert.equal(stillToSend(TOTAL, { wrapped: 0n, ether: 0n }), TOTAL + GAS_RESERVE)
})

test('what arrived already is not asked for again', () => {
  assert.equal(stillToSend(TOTAL, { wrapped: 0n, ether: parseEther('0.004') }), parseEther('0.006') + GAS_RESERVE)
  assert.equal(stillToSend(TOTAL, { wrapped: 0n, ether: TOTAL + GAS_RESERVE }), 0n)
})

test('a wallet that was interrupted after wrapping needs nothing more', () => {
  assert.equal(stillToSend(TOTAL, { wrapped: TOTAL, ether: 1n }), 0n)
})

test('a part can shrink to what arrived, for every run it makes', () => {
  const held = { wrapped: 0n, ether: 90n + GAS_RESERVE }
  assert.equal(amountFrom(DRAFT, held), 90n)
  assert.equal(amountFrom({ ...DRAFT, trigger: { kind: 'repeats' }, runs: 3 }, held), 30n)
  assert.equal(amountFrom(DRAFT, { wrapped: 0n, ether: GAS_RESERVE - 1n }), 0n)
})

const PRICED: MissionDraft = { ...DRAFT, trigger: { kind: 'falls', price: 5n } }
const gaps = (times: number[]) => times.toSorted((a, b) => a - b).flatMap((time, index, all) => (index ? [time - all[index - 1]!] : []))

test('parts never leave close together, whatever the dice say', () => {
  for (const roll of [0, 0.5, 0.999]) {
    for (const count of [2, 3, 5]) {
      const rolls = Array.from({ length: count }, (_, index) => (index % 2 ? 0 : roll))
      const moments = momentsFor(count, () => rolls.shift()!)
      assert.ok(gaps(moments.map(pauseUntil)).every((gap) => gap >= 50))
      assert.ok(moments.map(pauseUntil).every((pause) => pause <= 15 * 60))
    }
  }
})

test('a single buy leaves at once', () => {
  assert.equal(pauseUntil(momentsFor(1)[0]!), 0)
})

test('parts that wait for the same price trade at different times', () => {
  const waits = momentsFor(5).map((moment) => spreadOut(PRICED, moment).tableMinutes)
  assert.equal(new Set(waits).size, 5)
  assert.ok(waits.every((wait) => wait >= 1))
})

test('parts still differ when the wait is already as long as the engine allows', () => {
  const waits = momentsFor(5).map((moment) => spreadOut({ ...PRICED, tableMinutes: 1_440 }, moment).tableMinutes)
  assert.equal(new Set(waits).size, 5)
  assert.ok(waits.every((wait) => wait <= 1_440))
})

test('only a price brings parts together, so nothing else waits at the table', () => {
  assert.equal(spreadOut(DRAFT, 0.5).tableMinutes, 0)
  assert.equal(spreadOut({ ...DRAFT, trigger: { kind: 'repeats' } }, 0.5).tableMinutes, 0)
})

test('a part leaves when its pause is over', () => {
  assert.equal(departureOf({ pause: 60 }, 1_000), 61_000)
  assert.equal(departureOf({ pause: 60, leavesAt: 61_000 }, 65_000), 61_000)
})

test('parts that missed their time while the page was closed spread out again', () => {
  const later = 10_000_000
  assert.equal(departureOf({ pause: 60, leavesAt: 61_000 }, later), later + 60_000)
  assert.equal(departureOf({ pause: 300, leavesAt: 301_000 }, later), later + 300_000)
})

test('nobody is asked to pay again while their money is on another chain', () => {
  const empty = { wrapped: 0n, ether: 0n }
  assert.equal(asksForMoney(empty, false), true)
  assert.equal(asksForMoney(empty, true), false)
  // The rest of a short payment is still missing.
  assert.equal(asksForMoney({ wrapped: 0n, ether: 5n }, true), true)
})
