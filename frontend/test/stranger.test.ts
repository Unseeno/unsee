import assert from 'node:assert/strict'
import type { Address } from 'viem'
import { test } from 'node:test'
import { isHeld, joinFindings, needsTest, judgeMoney, judgeTransfer, verdict } from '../src/app/stranger.ts'

const A = '0x00000000000000000000000000000000000000A1'
const B = '0x00000000000000000000000000000000000000b2'
const MINE = '0x00000000000000000000000000000000000000c3'
const SHOP = '0x00000000000000000000000000000000000000D4'
const exchange = { address: SHOP as Address, sentToday: 900, sentEver: 50_000 }
const quiet = { address: SHOP as Address, sentToday: 1, sentEver: 40 }
const world = { own: [A, B, MINE] as const, paidBy: {} }

const payment = { amount: 5n, token: SHOP as Address }

const traces = (findings: readonly { isTrace: boolean }[]) => findings.filter(({ isTrace }) => isTrace).length

test('money from a busy sender leaves no trace, and the finding names the real number', () => {
  const findings = judgeMoney(A, [exchange], world)
  assert.equal(traces(findings), 0)
  assert.match(findings[0]!.text, /900/)
})

test('money from your own wallet is a trace, in any spelling of the address', () => {
  assert.equal(traces(judgeMoney(A, [{ ...exchange, address: MINE.toUpperCase().replace('0X', '0x') as Address }], world)), 1)
})

test('money from a quiet wallet is a trace, because it probably belongs to someone', () => {
  assert.equal(traces(judgeMoney(A, [quiet], world)), 1)
})

test('an old exchange on a slow day leaves no trace, but few others to hide among', () => {
  const [finding] = judgeMoney(A, [{ ...exchange, sentToday: 3 }], world)
  assert.equal(finding!.isTrace, false)
  assert.match(finding!.text, /few others/)
  assert.doesNotMatch(judgeMoney(A, [exchange], world)[0]!.text, /few others/)
})

test('one quiet sender behind two of your wallets ties them together', () => {
  const findings = judgeMoney(A, [quiet], { ...world, paidBy: { [B]: [SHOP.toLowerCase() as Address] } })
  assert.ok(findings.some(({ text }) => /another of your wallets/.test(text)))
})

test('a busy sender behind two of your wallets ties nothing together', () => {
  assert.equal(traces(judgeMoney(A, [exchange], { ...world, paidBy: { [B]: [SHOP] } })), 0)
})

test('money out of a contract is said to be unclear, and not called safe', () => {
  const [finding] = judgeMoney(A, [{}], world)
  assert.equal(finding!.isTrace, false)
  assert.match(finding!.text, /can’t see/)
})

test('sending to another wallet of yours is a trace', () => {
  assert.equal(traces(judgeTransfer(A, MINE, { ...payment, own: world.own, paidBy: {}, sent: [], now: 0 })), 1)
})

test('two wallets that pay into one address are tied together', () => {
  const sent = [{ from: B, to: SHOP, at: 0 }] as const
  assert.equal(traces(judgeTransfer(A, SHOP, { ...payment, own: world.own, paidBy: {}, sent, now: 9e9 })), 1)
  assert.equal(traces(judgeTransfer(B, SHOP, { ...payment, own: world.own, paidBy: {}, sent, now: 9e9 })), 0)
})

test('money that goes back to its sender is stopped, because an exchange would not credit it', () => {
  const findings = judgeTransfer(A, SHOP, { ...payment, own: world.own, paidBy: { [A]: [SHOP] }, sent: [], now: 0 })
  assert.equal(traces(findings), 1)
  assert.match(findings[0]!.text, /deposit address/)
})

test('two wallets that empty within the hour get a hint', () => {
  const sent = [{ from: B, to: MINE, at: 1_000 }] as const
  const soon = judgeTransfer(A, SHOP, { ...payment, own: world.own, paidBy: {}, sent, now: 1_000 + 60_000 })
  assert.equal(traces(soon), 0)
  assert.equal(soon.length, 1)
  assert.equal(judgeTransfer(A, SHOP, { ...payment, own: world.own, paidBy: {}, sent, now: 1_000 + 3 * 3_600_000 }).length, 0)
})

test('a buy waits for its owner when a stranger could trace its money', () => {
  const trace = [{ isTrace: true, text: '' }]
  assert.equal(isHeld({ findings: trace }), true)
  assert.equal(isHeld({ findings: trace, isAccepted: true }), false)
  assert.equal(isHeld({ findings: [{ isTrace: false, text: '' }] }), false)
  assert.equal(isHeld({}), false)
})

test('a trace on another chain holds the buy before its money crosses', () => {
  const trace = { isTrace: true, text: 'a' }
  assert.equal(isHeld({ crossing: { findings: [trace] } }), true)
  assert.equal(isHeld({ crossing: { findings: [trace] }, isAccepted: true }), false)
  assert.equal(isHeld({}), false)
})

test('a buy that goes on in spite of a trace never reads as passed', () => {
  const trace = { isTrace: true, text: 'paid by a person' }
  assert.equal(verdict({ findings: [{ isTrace: false, text: 'other money' }] }), 'Stranger Test passed.')
  assert.equal(verdict({ findings: [trace], isAccepted: true }), 'You chose to buy, although a stranger could trace this wallet.')
  assert.equal(verdict({ crossing: { findings: [trace] }, isAccepted: true }), 'You chose to buy, although a stranger could trace this wallet.')
  assert.equal(verdict({ findings: [trace] }), 'The buy is on hold, because a stranger could trace this wallet:')
})

test('what the bridge hides on Ink is known from the chain before it', () => {
  const trace = { isTrace: true, text: 'paid by a person' }
  const other = { isTrace: false, text: 'other money' }
  const [unclear] = judgeMoney(A, [{}], world)
  assert.deepEqual(joinFindings([trace], [unclear!, other]), [trace, other])
  assert.deepEqual(joinFindings([], [unclear!]), [unclear])
})

test('payments that nobody could follow hold the buy', () => {
  assert.equal(isHeld({ findings: judgeMoney(A, [{ isUnseen: true }], world) }), true)
})

test('a buy is tested again right before it leaves, unless its owner has accepted what was found', () => {
  const findings = [{ isTrace: false, text: 'a' }]
  assert.equal(needsTest({}), true)
  assert.equal(needsTest({ findings }), true)
  assert.equal(needsTest({ findings, isAccepted: true }), false)
  assert.equal(needsTest({ isAccepted: true }), true)
  // Nothing new comes to light about a buy that already waits for its owner.
  assert.equal(needsTest({ findings: [{ isTrace: true, text: 'b' }] }), false)
})
