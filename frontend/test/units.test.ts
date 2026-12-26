import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther } from 'viem'
import { formatCap, formatChange, formatPrice, formatUsd, shortAge, toEth, toWei, formatAmount, formatCredits, formatEthPrice, parseAmount, shortAddress, timeLeft } from '../src/app/units.ts'

test('amounts are read the way people type them', () => {
  assert.equal(parseAmount('0.01', 18), parseEther('0.01'))
  assert.equal(parseAmount('1,250.5', 6), 1_250_500_000n)
  assert.equal(parseAmount(' .5 ', 18), parseEther('0.5'))
})

test('a comma can separate thousands or decimals, and is refused when it could be either', () => {
  assert.equal(parseAmount('0,05', 18), parseEther('0.05'))
  assert.equal(parseAmount('1,5', 18), parseEther('1.5'))
  assert.equal(parseAmount('1,250,000', 6), 1_250_000_000_000n)
  for (const text of ['1,250', '1.250,5', '1,25,000', ',']) assert.equal(parseAmount(text, 18), undefined, text)
})

test('anything that is not a positive amount is refused', () => {
  for (const text of ['', '0', '-1', 'abc', '1.2.3', '1e5', '0.0000001']) assert.equal(parseAmount(text, 6), undefined, text)
})

test('amounts keep their meaningful digits and never round up to money that is not there', () => {
  assert.equal(formatAmount(parseEther('0.0199996'), 18), '0.01999')
  assert.equal(formatAmount(parseEther('1234567.891'), 18), '1,234,567')
  assert.equal(formatAmount(parseEther('12.3456'), 18), '12.34')
  assert.equal(formatAmount(0n, 18), '0')
  assert.equal(formatAmount(1n, 18), '<0.000001')
  assert.equal(formatAmount(parseEther('2'), 18), '2')
})

test('tiny token prices stay readable', () => {
  assert.equal(formatEthPrice(parseEther('0.000000042')), '0.000000042')
  assert.equal(formatEthPrice(1_234_567_890n), '0.000000001234')
})

test('addresses are shortened, time left is told in its two largest units', () => {
  assert.equal(shortAddress('0xcf010BA185Fd6ee6027b141e2C32614D673f8258'), '0xcf01…8258')
  assert.equal(timeLeft(3 * 86_400 + 7_200), '3 days 2 hours')
  assert.equal(timeLeft(7 * 86_400 - 5), '7 days')
  assert.equal(timeLeft(86_400), '1 day')
  assert.equal(timeLeft(5_400), '1 hour 30 minutes')
  assert.equal(timeLeft(125), '3 minutes')
  assert.equal(timeLeft(20), 'less than a minute')
})

test('credits read as a count with its noun', () => {
  assert.equal(formatCredits(1), '1 credit')
  assert.equal(formatCredits(0), '0 credits')
  assert.equal(formatCredits(1000), '1,000 credits')
  assert.equal(formatCredits(92.5512), '92.55 credits')
})

test('tiny prices are written out in full', () => {
  assert.equal(formatPrice(0.000004420186), '0.00000442')
  assert.equal(formatPrice(0.00000000312), '0.00000000312')
  assert.equal(formatPrice(0.0000999999), '0.0001')
  assert.equal(formatPrice(0.012345), '0.01235')
  assert.equal(formatPrice(0.1417), '0.1417')
  assert.equal(formatPrice(12.3456), '12.35')
  assert.equal(formatPrice(1574.44), '1,574')
  assert.equal(formatPrice(0), '0')
})

test('large sums in dollars are shortened', () => {
  assert.equal(formatUsd(6_343_505), '$6.34M')
  assert.equal(formatUsd(414_560), '$415K')
  assert.equal(formatUsd(12.3), '$12.3')
  assert.equal(formatUsd(0.004), '<$0.01')
  assert.equal(formatUsd(0), '$0')
})

test('market caps keep the digits that move', () => {
  assert.equal(formatCap(10_741_234), '$10.74M')
  assert.equal(formatCap(5_038.4), '$5,038')
  assert.equal(formatCap(93_312), '$93.31K')
  assert.equal(formatCap(0), '$0')
})

test('changes carry their sign', () => {
  assert.equal(formatChange(12.34), '+12.3%')
  assert.equal(formatChange(-0.585), '−0.6%')
  assert.equal(formatChange(0), '0%')
  assert.equal(formatChange(0.01), '0%')
  assert.equal(formatChange(3115.098), '+3,115%')
})

test('prices travel between the chart and an order without losing their size', () => {
  assert.equal(toWei(0.00000442), 4_420_000_000_000n)
  assert.equal(toWei(1e-19), 0n)
  assert.equal(toEth(4_420_000_000_000n), 0.00000442)
})

test('the age of a coin or a trade is one short word', () => {
  assert.equal(shortAge(5), '5s')
  assert.equal(shortAge(125), '2m')
  assert.equal(shortAge(7_300), '2h')
  assert.equal(shortAge(200_000), '2d')
  assert.equal(shortAge(-3), '0s')
})
