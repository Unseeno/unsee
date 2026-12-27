import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeFunctionData, parseEther, type Address } from 'viem'
import { amountToSend, depositOf, ENTRIES, isTestedOn, shortOf, spokePoolAbi, usableOf, type BridgeQuote, type Entry } from '../src/app/entry.ts'

const WALLET = '0x00000000000000000000000000000000000000A1' as Address
const [base] = ENTRIES
const quote: BridgeQuote = {
  outputAmount: '4996000000000000',
  timestamp: '1798381463',
  fillDeadline: '1798388663',
  exclusiveRelayer: '0xFD03AbCAdaF3F930fA4E37Eb2f6ea3A44a41b7F0',
  exclusivityDeadline: 3,
}

test('the money goes to the same wallet on Ink, whatever the quote says', () => {
  const { target, value, data } = depositOf(base!, WALLET, parseEther('0.005'), { ...quote, recipient: '0xbad' } as BridgeQuote)
  assert.equal(target, base!.spokePool)
  assert.equal(value, parseEther('0.005'))
  const { functionName, args } = decodeFunctionData({ abi: spokePoolAbi, data })
  assert.equal(functionName, 'depositV3')
  assert.equal(args[0], WALLET)
  assert.equal(args[1], WALLET)
  assert.equal(args[4], parseEther('0.005'))
  assert.equal(args[5], 4_996_000_000_000_000n)
  assert.equal(args[6], 57_073n)
  assert.equal(args[11], '0x')
})

test('a quote that takes more than 2% is refused', () => {
  assert.throws(() => depositOf(base!, WALLET, parseEther('0.005'), { ...quote, outputAmount: '4899999999999999' }), /2%/)
})

test('a quote that promises more than was sent is refused', () => {
  assert.throws(() => depositOf(base!, WALLET, parseEther('0.005'), { ...quote, outputAmount: '5000000000000001' }), /quote/)
})

test('what someone sends covers the bridge and its network fee', () => {
  const missing = parseEther('0.005')
  const sent = amountToSend(missing)
  assert.ok(sent > missing)
  assert.ok(sent < (missing * 103n) / 100n)
  // At the usual fee of 0.1%, enough arrives.
  assert.ok((usableOf(sent) * 999n) / 1000n >= missing)
})

test('dust stays where it is', () => {
  assert.equal(usableOf(parseEther('0.0003')), 0n)
})

test('money is tested again on a chain once more of it comes in after a crossing', () => {
  const [base, optimism] = ENTRIES as [Entry, Entry]
  const crossing = { from: 'Base', findings: [] }
  assert.equal(isTestedOn(base, undefined), false)
  assert.equal(isTestedOn(base, crossing), true)
  assert.equal(isTestedOn(optimism, crossing), false)
  assert.equal(isTestedOn(base, { ...crossing, deposit: '0x01' }), false)
})

test('money that is too little to cross says how much is missing', () => {
  const least = parseEther('0.00052')
  assert.equal(shortOf(parseEther('0.0004')), least - parseEther('0.0004'))
  assert.equal(shortOf(least), 0n)
  // What stays behind for gas is no payment.
  assert.equal(shortOf(parseEther('0.0000196')), 0n)
  assert.equal(shortOf(0n), 0n)
})
