import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Address } from 'viem'
import { ETH, WETH, eachOnce } from '../src/app/tokens.ts'

test('a token shows up once, however its address is written', () => {
  const token = { address: '0x00000000000000000000000000000000000000Ab' as Address, symbol: 'AB', decimals: 18 }
  const again = { ...token, address: token.address.toLowerCase() as Address }
  assert.deepEqual(eachOnce([ETH, WETH, token, { ...WETH }, again]), [ETH, WETH, token])
})
