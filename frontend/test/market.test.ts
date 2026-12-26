import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ListedCoin } from '../../backend/src/market/market.ts'
import { arrange, firstCoin, namesakeOf } from '../src/app/trade/coin-list.ts'

const coin = (symbol: string, changes: Partial<ListedCoin> = {}): ListedCoin => ({
  address: `0x${Buffer.from(symbol).toString('hex').padEnd(40, '0')}`,
  poolId: '0x00',
  name: `${symbol} coin`,
  symbol,
  decimals: 18,
  priceEth: 1,
  ethUsd: 1,
  change1h: 0,
  change24h: 0,
  volumeUsd: 0,
  trades: 0,
  liquidityUsd: 0,
  isTrap: false,
  marketCapUsd: 0,
  createdAt: 0,
  hasLogo: false,
  trend: [],
  ...changes,
})
const symbols = (list: ListedCoin[]) => list.map(({ symbol }) => symbol)

test('coins can be put in order by what traders look for', () => {
  const list = [
    coin('A', { volumeUsd: 5, change24h: -50, createdAt: 3 }),
    coin('B', { volumeUsd: 9, change24h: 10, createdAt: 1 }),
    coin('C', { volumeUsd: 1, change24h: 80, createdAt: 2 }),
  ]
  assert.deepEqual(symbols(arrange(list, 'traded', '')), ['B', 'A', 'C'])
  assert.deepEqual(symbols(arrange(list, 'rising', '')), ['C', 'B', 'A'])
  assert.deepEqual(symbols(arrange(list, 'falling', '')), ['A', 'B', 'C'])
  assert.deepEqual(symbols(arrange(list, 'new', '')), ['A', 'C', 'B'])
  assert.deepEqual(symbols(list), ['A', 'B', 'C'])
})

test('a search looks at names, symbols and addresses', () => {
  const list = [coin('HKT', { name: 'Hookit' }), coin('INKU')]
  assert.deepEqual(symbols(arrange(list, 'traded', ' hook ')), ['HKT'])
  assert.deepEqual(symbols(arrange(list, 'traded', 'inku')), ['INKU'])
  assert.deepEqual(symbols(arrange(list, 'traded', list[0]!.address.toUpperCase())), ['HKT'])
})

test('a copy is told apart from the coin it copies', () => {
  const original = coin('HKT', { liquidityUsd: 400_000 })
  const copy = coin('hkt', { address: `0x${'99'.repeat(20)}`, liquidityUsd: 3_000 })
  assert.equal(namesakeOf(copy, [original, copy]), original)
  assert.equal(namesakeOf(original, [original, copy]), undefined)
})

test('HKT opens first, however much the others trade', () => {
  const hkt = coin('HKT', { address: '0xcf010ba185fd6ee6027b141e2c32614d673f8258', volumeUsd: 1 })
  const copy = coin('HKT', { volumeUsd: 9 })
  assert.equal(firstCoin([copy, hkt]), hkt)
})

test('the most traded coin opens first when HKT is not listed', () => {
  const busy = coin('B', { volumeUsd: 9 })
  assert.equal(firstCoin([coin('A', { volumeUsd: 2 }), busy]), busy)
  assert.equal(firstCoin([]), undefined)
})

test('crashed coins and test tokens stay off the list until someone searches for them', () => {
  const list = [
    coin('OK', { change24h: -60, marketCapUsd: 5_000 }),
    coin('RUG', { change24h: -99.6, marketCapUsd: 90_000 }),
    coin('OLDRUG', { change24h: 2, marketCapUsd: 30 }),
    coin('TEST', { marketCapUsd: 5_000 }),
    coin('ABC', { name: 'My test token', marketCapUsd: 5_000 }),
    coin('TST2', { name: 'test2', marketCapUsd: 5_000 }),
    coin('CONTEST', { name: 'The Greatest', marketCapUsd: 5_000 }),
  ]
  assert.deepEqual(symbols(arrange(list, 'traded', '')), ['OK', 'CONTEST'])
  assert.deepEqual(symbols(arrange(list, 'traded', 'rug')), ['RUG', 'OLDRUG'])
  assert.deepEqual(symbols(arrange(list, 'traded', 'my test')), ['ABC'])
})

test('traps stay off the list until someone searches for them', () => {
  const list = [coin('OK'), coin('TRAP', { isTrap: true })]
  assert.deepEqual(symbols(arrange(list, 'traded', '')), ['OK'])
  assert.deepEqual(symbols(arrange(list, 'traded', 'trap')), ['TRAP'])
})

test('a coin without a known market cap is not taken for a crashed one', () => {
  assert.deepEqual(symbols(arrange([coin('A', { marketCapUsd: 0 })], 'traded', '')), ['A'])
})
