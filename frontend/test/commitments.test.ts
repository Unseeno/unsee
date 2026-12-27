import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Address, Hex } from 'viem'
import type { Swap } from '../../backend/src/chain/seaport.ts'
import type { Mission } from '../src/app/belongings.ts'
import { committed, toWrap } from '../src/app/commitments.ts'
import { WETH, type Token } from '../src/app/tokens.ts'

const ALICE: Address = '0x00000000000000000000000000000000000000a1'
const BOB: Address = '0x00000000000000000000000000000000000000b0'
const COIN: Token = { address: '0x00000000000000000000000000000000000000c0', symbol: 'COIN', decimals: 18 }

function gives(token: Token, amount: bigint): Swap {
  return { offerer: ALICE, settler: BOB, gives: { token: token.address, amount }, wants: [], isDivisible: true, deadline: 0n, counter: 0n, salt: '0x' }
}

function mission(id: string, swaps: Swap[], account = ALICE): Mission {
  const [spends, receives] = swaps[0]?.gives.token === COIN.address ? [COIN, WETH] : [WETH, COIN]
  return { id, sentence: 'Buy', orderHash: '0x' as Hex, swaps, sentAfter: 0n, account, spends, receives, runs: 1, expiresAt: 0 }
}

test('a waiting mission still needs everything it was given', () => {
  assert.equal(committed(WETH, ALICE, [mission('a', [gives(WETH, 200n)])], {}), 200n)
})

test('what a mission has spent already is no longer needed', () => {
  const reports = { a: { status: 'active', readAt: 0, runs: 0, spent: 150n } } as const
  assert.equal(committed(WETH, ALICE, [mission('a', [gives(WETH, 200n)])], reports), 50n)
})

test('missions that are over, of another account or of another token need nothing', () => {
  const missions = [mission('over', [gives(WETH, 1n)]), mission('bob', [gives(WETH, 2n)], BOB), mission('coin', [gives(COIN, 4n)])]
  assert.equal(committed(WETH, ALICE, missions, { over: { status: 'stopped', readAt: 0, runs: 0 } }), 0n)
})

test('a round trip needs only the tokens it has bought and not sold yet', () => {
  const trip = mission('a', [gives(WETH, 200n), gives(COIN, 90n)])
  assert.equal(committed(COIN, ALICE, [trip], {}), 0n)
  const reports = { a: { status: 'active', readAt: 0, runs: 1, spent: 200n, received: 100n, sale: { sold: 30n, returned: 60n } } } as const
  assert.equal(committed(COIN, ALICE, [trip], reports), 60n)
})

test('wraps enough for the new order and the waiting ones together', () => {
  assert.equal(toWrap(100n, { wrapped: 200n, ether: 1_000n, committed: 200n }), 100n)
  assert.equal(toWrap(100n, { wrapped: 300n, ether: 1_000n, committed: 200n }), 0n)
})

test('wraps what there is when it is not enough for all of them', () => {
  assert.equal(toWrap(100n, { wrapped: 100n, ether: 70n, committed: 100n }), 70n)
  assert.equal(toWrap(100n, { wrapped: 100n, ether: 0n, committed: 100n }), 0n)
})
