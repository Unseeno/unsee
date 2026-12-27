import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseEther } from 'viem'
import { prove, proofText, type TradeFacts } from '../src/app/trade-proof.ts'

const HASH = `0x${'ab'.repeat(32)}` as const
const LATER = `0x${'cd'.repeat(32)}` as const
const DECIMALS = 18
const stop = { kind: 'price_below', price: parseEther('0.9') } as const
/** Sells 100 tokens. The prices are those of the minute before. */
const sale = (prices: string[], returned: string, hash: TradeFacts['hash'] = HASH): TradeFacts => ({
  hash,
  prices: prices.map((price) => parseEther(price)),
  isBuy: false,
  spent: parseEther('100'),
  received: parseEther(returned),
})

test('a sale after the price fell far enough kept its condition', () => {
  const proof = prove([{ trigger: stop, trades: [sale(['1', '0.95', '0.89'], '87')] }], DECIMALS)
  assert.equal(proof.condition, 'held')
  assert.equal(proof.early, undefined)
  assert.match(proofText(proof), /^Checked on the chain: the price had reached the signed condition/)
})

test('a sale while the price was still up is called out, with its transaction', () => {
  const proof = prove([{ trigger: stop, trades: [sale(['1', '1.2'], '118')] }], DECIMALS)
  assert.deepEqual([proof.condition, proof.early], ['broken', HASH])
  assert.match(proofText(proof), /never reached the signed condition in the minute before/)
})

test('one early trade among good ones is enough', () => {
  const trades = [sale(['0.8'], '79'), sale(['1.1'], '109', LATER)]
  assert.equal(prove([{ trigger: stop, trades }], DECIMALS).early, LATER)
})

test('a price that touched the condition and came back counts', () => {
  assert.equal(prove([{ trigger: stop, trades: [sale(['1', '0.9', '0.93'], '92')] }], DECIMALS).condition, 'held')
})

test('each side of a round trip is held against its own condition', () => {
  const buy: TradeFacts = { hash: HASH, prices: [parseEther('1')], isBuy: true, spent: parseEther('100'), received: parseEther('98') }
  const exit = { kind: 'price_outside', floor: parseEther('0.8'), target: parseEther('1.5') } as const
  const legs = (price: string) => [{ trades: [buy] }, { trigger: exit, trades: [sale([price], '98', LATER)] }]
  assert.equal(prove(legs('1.6'), DECIMALS).condition, 'held')
  assert.deepEqual([prove(legs('1.2'), DECIMALS).condition, prove(legs('1.2'), DECIMALS).early], ['broken', LATER])
})

test('says how much of the pool’s last price before the trade arrived', () => {
  const proof = prove([{ trades: [sale(['2', '1'], '97.5')] }], DECIMALS)
  assert.equal(proof.keptPercent, 97.5)
  assert.match(proofText(proof), /97\.5%/)
})

test('counts a buy the other way round, for tokens with other decimals', () => {
  const buy: TradeFacts = { hash: HASH, prices: [parseEther('0.5')], isBuy: true, spent: parseEther('1'), received: 1_960_000n }
  assert.equal(prove([{ trades: [buy] }], 6).keptPercent, 98)
})

test('claims nothing about a condition that nobody can look up', () => {
  const proof = prove([{ trades: [sale(['1'], '98')] }], DECIMALS)
  assert.equal(proof.condition, 'none')
  assert.doesNotMatch(proofText(proof), /condition/)
})
