import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountProblem, recipientProblem } from '../src/app/send-checks.ts'
import { ETH, WETH } from '../src/app/tokens.ts'

const WALLET = '0x0000000000000000000000000000000000000011'
const OTHER = '0x0000000000000000000000000000000000000022'
const COIN = { address: '0x0000000000000000000000000000000000000033', symbol: 'HKT', decimals: 18 } as const

test('an address that swallows the money is refused', () => {
  assert.match(recipientProblem(WALLET, COIN.address, [ETH, WETH, COIN])!, /HKT itself/)
  assert.match(recipientProblem(WALLET, WETH.address, [ETH, WETH, COIN])!, /WETH itself/)
  assert.match(recipientProblem(WALLET, '0x0000000000000000000000000000000000000000', [ETH, WETH])!, /Nobody/)
  assert.match(recipientProblem(WALLET, '0x000000000000000000000000000000000000dEaD', [ETH, WETH])!, /Nobody/)
})

test('the sending wallet, a mistyped address and an unfinished one are pointed out', () => {
  assert.match(recipientProblem(WALLET, WALLET.toLowerCase(), [])!, /this wallet’s own/)
  assert.match(recipientProblem(WALLET, '0x1234', [])!, /full/)
  assert.match(recipientProblem(WALLET, 'vitalik.eth', [])!, /0x/)
})

test('a normal address and an empty field are fine', () => {
  assert.equal(recipientProblem(WALLET, OTHER, [ETH, WETH, COIN]), undefined)
  assert.equal(recipientProblem(WALLET, '', []), undefined)
})

test('an amount that could be read in two ways is not guessed', () => {
  assert.match(amountProblem('1,250', COIN, 10n ** 24n, 10n ** 24n)!, /0\.05/)
  assert.match(amountProblem('abc', ETH, 1n, 1n)!, /0\.05/)
  assert.equal(amountProblem('', ETH, 1n, 1n), undefined)
  assert.equal(amountProblem('0,5', ETH, 10n ** 18n, 10n ** 18n), undefined)
})

test('the network fee is left in the wallet', () => {
  const [balance, most] = [10n ** 18n, 9n * 10n ** 17n]
  assert.match(amountProblem('0.95', ETH, most, balance)!, /At most 0\.9 ETH/)
  assert.match(amountProblem('2', ETH, most, balance)!, /only 1 ETH/)
  assert.equal(amountProblem('0.9', ETH, most, balance), undefined)
})
