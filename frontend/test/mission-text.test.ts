import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther, zeroAddress } from 'viem'
import { WETH } from '../src/app/tokens.ts'
import { lineTitle, reportText, type ReportedMission } from '../src/app/trade/mission-text.ts'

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
