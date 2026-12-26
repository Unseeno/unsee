import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zeroAddress, type Address } from 'viem'
import { CoinDirectory, geckoPages, type ListPage } from '../src/market/coin-directory.ts'

const token = (digit: string) => `0x${digit.repeat(40)}`
const poolId = (digit: string) => `0x${digit.repeat(64)}`

interface Listing {
  digit: string
  pool?: string
  dex?: string
  quote?: string
  liquidity?: string
  name?: string
  symbol?: string
  image?: string | null
}

function pageOf(...listings: Listing[]): ListPage {
  return {
    data: listings.map(({ digit, pool = digit, dex = 'uniswap-v4-ink', quote = zeroAddress, liquidity = '50000' }) => ({
      attributes: {
        address: poolId(pool),
        base_token_price_usd: '0.5',
        base_token_price_native_currency: '0.0002',
        fdv_usd: '900',
        market_cap_usd: null,
        reserve_in_usd: liquidity,
        pool_created_at: '2026-12-01T00:00:00Z',
        price_change_percentage: { h1: '-2.5', h24: '10' },
        volume_usd: { h24: '1234.5' },
        transactions: { h24: { buys: 3, sells: 4 } },
      },
      relationships: {
        base_token: { data: { id: `ink_${token(digit)}` } },
        quote_token: { data: { id: `ink_${quote}` } },
        dex: { data: { id: dex } },
      },
    })),
    included: listings.map(({ digit, name = `Coin ${digit}`, symbol = `C${digit}`, image = null }) => ({
      id: `ink_${token(digit)}`,
      attributes: { address: token(digit), name, symbol, decimals: 18, image_url: image },
    })),
  }
}

const directoryOf = (...pages: ListPage[]) =>
  new CoinDirectory({ pages: pages.map((_, position) => position), pauseMs: 0, readPage: async (page) => pages[page as number]! })

test('coins that trade against ETH on Uniswap v4 are listed', async () => {
  const directory = directoryOf(pageOf({ digit: '1' }))
  await directory.refresh()
  assert.deepEqual(directory.coins, [
    {
      address: token('1'),
      poolId: poolId('1'),
      name: 'Coin 1',
      symbol: 'C1',
      decimals: 18,
      priceEth: 0.0002,
      ethUsd: 2_500,
      change1h: -2.5,
      change24h: 10,
      volumeUsd: 1_234.5,
      trades: 7,
      liquidityUsd: 50_000,
      marketCapUsd: 900,
      createdAt: 1_796_083_200,
      logoUrl: undefined,
    },
  ])
})

test('other exchanges, other pairs and thin pools are left out', async () => {
  const directory = directoryOf(
    pageOf({ digit: '1' }, { digit: '2', dex: 'uniswap-v3-ink' }, { digit: '3', quote: token('9') }, { digit: '4', liquidity: '999' }),
  )
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ symbol }) => symbol), ['C1'])
})

test('a coin with several pools is listed once, with its deepest pool', async () => {
  const directory = directoryOf(pageOf({ digit: '1', pool: 'a', liquidity: '2000' }), pageOf({ digit: '1', pool: 'b', liquidity: '9000' }))
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ poolId }) => poolId), [poolId('b')])
})

test('invisible characters are removed from names and long ones are cut', async () => {
  const directory = directoryOf(pageOf({ digit: '1', name: `Real\u202e\u200b${'x'.repeat(80)}` }))
  await directory.refresh()
  assert.equal(directory.coins[0]!.name, `Real${'x'.repeat(36)}`)
})

test('the last good list stays when the source fails', async () => {
  let isDown = false
  const directory = new CoinDirectory({
    pages: [0],
    pauseMs: 0,
    readPage: async () => {
      if (isDown) throw new Error('429')
      return pageOf({ digit: '1' })
    },
  })
  await directory.refresh()
  isDown = true
  await assert.rejects(directory.refresh())
  assert.equal(directory.coins.length, 1)
})

test('one page that fails does not hide the others', async () => {
  const directory = new CoinDirectory({
    pages: [0, 1],
    pauseMs: 0,
    readPage: async (page) => {
      if (page === 1) throw new Error('429')
      return pageOf({ digit: '1' })
    },
  })
  await directory.refresh()
  assert.equal(directory.coins.length, 1)
})

test('a coin that is missing from the list for a while keeps its place', async () => {
  let page = pageOf({ digit: '1' }, { digit: '2' })
  const directory = new CoinDirectory({ pages: [0], pauseMs: 0, readPage: async () => page })
  await directory.refresh()
  page = pageOf({ digit: '1' })
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ symbol }) => symbol).sort(), ['C1', 'C2'])
  for (let round = 0; round < 20; round++) await directory.refresh()
  assert.deepEqual(directory.coins.map(({ symbol }) => symbol), ['C1'])
})

test('a coin whose liquidity is gone disappears at once', async () => {
  let page = pageOf({ digit: '1' }, { digit: '2' })
  const directory = new CoinDirectory({ pages: [0], pauseMs: 0, readPage: async () => page })
  await directory.refresh()
  page = pageOf({ digit: '1' }, { digit: '2', liquidity: '3' })
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ symbol }) => symbol), ['C1'])
})

test('a coin keeps its deepest pool while the list is read again', async () => {
  const seen: string[] = []
  const pages = [pageOf({ digit: '1', pool: 'a', liquidity: '2000' }), pageOf({ digit: '1', pool: 'b', liquidity: '9000' })]
  const directory: CoinDirectory = new CoinDirectory({
    pages: [0, 1],
    pauseMs: 0,
    readPage: async (page) => {
      seen.push(...directory.coins.map(({ poolId }) => poolId))
      return pages[page as number]!
    },
  })
  await directory.refresh()
  seen.length = 0
  await directory.refresh()
  assert.deepEqual(seen, [poolId('b'), poolId('b')])
})

test('a coin moves to another pool once that one is the deepest', async () => {
  let deepest = 'a'
  const directory = new CoinDirectory({
    pages: [0],
    pauseMs: 0,
    readPage: async () =>
      pageOf(...['a', 'b'].map((pool) => ({ digit: '1', pool, liquidity: pool === deepest ? '9000' : '2000' }))),
  })
  await directory.refresh()
  deepest = 'b'
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ poolId }) => poolId), [poolId('b')])
})

test('our own coin is listed even when no ranking mentions it', async () => {
  const [first] = geckoPages(token('1') as Address)
  const directory = new CoinDirectory({
    pages: geckoPages(token('1') as Address),
    pauseMs: 0,
    readPage: async (page) => (page === first ? pageOf({ digit: '1' }) : pageOf({ digit: '2' })),
  })
  await directory.refresh()
  assert.match(first!, new RegExp(`^tokens/${token('1')}/pools`))
  assert.deepEqual(directory.coins.map(({ symbol }) => symbol), ['C1', 'C2'])
})

test('coins that borrow the name or the ticker of our own are left out, even while our own is missing', async () => {
  const listed = async (...listings: Listing[]) => {
    const directory = new CoinDirectory({
      pages: [0],
      pauseMs: 0,
      project: { address: token('A') as Address, name: 'Unseeno', symbol: 'UNSEE' },
      readPage: async () => pageOf(...listings, { digit: '1', name: 'Unseen', symbol: 'UNS' }),
    })
    await directory.refresh()
    return directory.coins.map(({ address }) => address)
  }
  const copies = [
    { digit: '2', name: 'Something else', symbol: '$un\u200bSEE' },
    { digit: '3', name: 'UNSEENO ', symbol: 'U' },
    { digit: '4', name: 'Ünsëenó', symbol: 'U' },
    { digit: '5', name: 'Uns33n0', symbol: 'U' },
    { digit: '6', name: 'New', symbol: 'UN$EE' },
    { digit: '7', name: 'ᴜɴꜱᴇᴇ', symbol: 'U' },
    { digit: '8', name: 'Unsee Token', symbol: 'U' },
    { digit: '9', name: 'New', symbol: '$$UNSEE$' },
    { digit: 'b', name: 'UN$SEENO', symbol: 'U' },
    { digit: 'c', name: 'The $UNSEE', symbol: 'U' },
    { digit: 'd', name: 'New', symbol: '$UN$EE' },
    { digit: 'e', name: 'UN$$EENO$', symbol: 'U' },
    { digit: 'f', name: 'New', symbol: 'UN＄EE' },
  ]
  assert.deepEqual(await listed(...copies), [token('1')])
  assert.deepEqual(await listed(...copies, { digit: 'a', name: 'Unseeno', symbol: 'UNSEE' }), [token('a'), token('1')])
})

test('coins that dress up Latin names with letters from other alphabets are left out', async () => {
  const directory = directoryOf(
    pageOf(
      { digit: '1', symbol: 'UNS\u0415\u0415' },
      { digit: '2', symbol: '\ua4f4\ua4e0\ua4e2\ua4f0\ua4f0' },
      { digit: '3', symbol: '狗DOGE' },
      { digit: '4', symbol: 'КОТ' },
    ),
  )
  await directory.refresh()
  assert.deepEqual(directory.coins.map(({ address }) => address), [token('3'), token('4')])
})
