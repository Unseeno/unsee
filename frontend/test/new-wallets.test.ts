import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther } from 'viem'
import type { MissionDraft } from '../src/app/order.ts'
import { GAS_RESERVE } from '../src/app/commitments.ts'
import { amountFrom, leastShare, splitAmount, spreadOut, stillToSend } from '../src/app/new-wallets.ts'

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

test('split parts wait for different times before they trade', () => {
  const rolls = [0, 0.5]
  const random = () => rolls.shift()!
  const first = spreadOut(DRAFT, random)
  const second = spreadOut(DRAFT, random)
  assert.ok(first.tableMinutes >= 1)
  assert.ok(second.tableMinutes > first.tableMinutes)
  assert.ok(Number.isInteger(second.tableMinutes))
})

test('the wait never exceeds the day that the engine allows', () => {
  assert.equal(spreadOut({ ...DRAFT, tableMinutes: 1_440 }, () => 0.99).tableMinutes, 1_440)
})
