import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, zeroAddress, type Address } from 'viem'
import type { Swap } from '../../backend/src/chain/seaport.ts'
import { WETH } from '../src/app/tokens.ts'
import { feeNote, lineTitle, reportText, type ReportedMission } from '../src/app/trade/mission-text.ts'

const NOW = 1_800_000_000
const ETH = { address: zeroAddress, symbol: 'ETH', decimals: 18 }
const HKT = { address: '0xcf010BA185Fd6ee6027b141e2C32614D673f8258', symbol: 'HKT', decimals: 18 } as const
const roundTrip: ReportedMission = { runs: 1, expiresAt: NOW + 86_400, exitHash: `0x${'11'.repeat(32)}`, spends: ETH, receives: HKT }
const bought = { status: 'active', readAt: 0, runs: 1, spent: parseEther('0.1'), received: parseEther('27070') } as const

test('says that a round trip watches its exit once it has bought', () => {
  assert.match(reportText(roundTrip, bought, NOW), /for 27,070 HKT\. Now it watches your exit\. .+ left\.$/)
})

test('stops saying that it watches once the exit has sold, even before the server closes the mission', () => {
  const text = reportText(roundTrip, { ...bought, sale: { sold: parseEther('27068'), returned: parseEther('0.12') } }, NOW)
  assert.match(text, /sold again for 0\.12 ETH\. That is \+20/)
  assert.doesNotMatch(text, /watches|left/)
})

test('a sale that is still going on does not look like a loss', () => {
  const text = reportText(roundTrip, { ...bought, sale: { sold: parseEther('9000'), returned: parseEther('0.04') } }, NOW)
  assert.match(text, /and sold 9,000 HKT of it for 0\.04 ETH so far\. .+ left\.$/)
  assert.doesNotMatch(text, /That is/)
})

test('waits in the dark before the first trade', () => {
  assert.match(reportText(roundTrip, { status: 'active', readAt: 0, runs: 0 }, NOW), /^Waiting in the dark\. .+ left\.$/)
})

test('an order that found a counterpart for only a part says what has traded already', () => {
  const order = { ...roundTrip, exitHash: undefined }
  const partly = { ...bought, runs: 0 }
  assert.match(reportText(order, partly, NOW), /swapped 0\.1 ETH for 27,070 HKT.* The rest is still waiting\. .+ left\.$/)
})
test('the line in the chart says what a waiting mission will do', () => {
  assert.equal(lineTitle({ spends: WETH }), 'Your buy')
  assert.equal(lineTitle({ spends: HKT }), 'Your sell')
})

const swap = (token: Address, gives: string, wanted: Address, least: string) =>
  ({ gives: { token, amount: parseEther(gives) }, wants: [{ token: wanted, amount: parseEther(least), recipient: zeroAddress }] }) as unknown as Swap
const buy = { runs: 1, swaps: [swap(WETH.address, '0.0002', HKT.address, '30')] }
const LEAST = parseEther('0.00021')

test('says that a trade may wait for a lower network fee, instead of leaving people to wonder', () => {
  assert.match(feeNote(buy, undefined, LEAST)!, /network fee is too high for a trade this small/)
  assert.equal(feeNote(buy, undefined, parseEther('0.00019')), undefined)
})

test('a sale counts for the ETH it brings, and every run for itself', () => {
  assert.ok(feeNote({ runs: 1, swaps: [swap(HKT.address, '30', WETH.address, '0.0002')] }, undefined, LEAST))
  assert.equal(feeNote({ runs: 1, swaps: [swap(HKT.address, '30', WETH.address, '0.0003')] }, undefined, LEAST), undefined)
  assert.ok(feeNote({ runs: 4, swaps: [swap(WETH.address, '0.0008', HKT.address, '120')] }, undefined, LEAST))
})

test('what is left of an order counts, and nothing does once it is over', () => {
  const order = { runs: 1, swaps: [swap(WETH.address, '0.001', HKT.address, '150')] }
  const active = { status: 'active', readAt: 0, runs: 1 } as const
  assert.equal(feeNote(order, active, LEAST), undefined)
  assert.ok(feeNote(order, { ...active, spent: parseEther('0.0009') }, LEAST))
  assert.equal(feeNote(order, { ...active, spent: parseEther('0.001') }, LEAST), undefined)
  assert.equal(feeNote(buy, { ...active, status: 'done' }, LEAST), undefined)
})

test('a round trip that has bought is worth what it paid', () => {
  const trip = { runs: 1, swaps: [swap(WETH.address, '0.0002', HKT.address, '30'), swap(HKT.address, '33', WETH.address, '0.0001')] }
  const holding = { status: 'active', readAt: 0, runs: 1, spent: parseEther('0.0002'), received: parseEther('32') } as const
  assert.ok(feeNote(trip, holding, LEAST))
  assert.equal(feeNote(trip, holding, parseEther('0.00015')), undefined)
})
