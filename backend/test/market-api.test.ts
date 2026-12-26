import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Address, Hex } from 'viem'
import { BarSeries } from '../src/market/bars.ts'
import type { Coin } from '../src/market/coin-directory.ts'
import { LogoStore } from '../src/market/logos.ts'
import { Market, type SwapHistory } from '../src/market/market.ts'
import { createMarketApi } from '../src/market/routes.ts'

const POOL: Hex = `0x${'aa'.repeat(32)}`
const TOKEN: Address = `0x${'11'.repeat(20)}`
const NOW = 1_790_000_000
const HOUR = 3_600

const coin: Coin = {
  address: TOKEN,
  poolId: POOL,
  name: 'Coin',
  symbol: 'COIN',
  decimals: 18,
  priceEth: 0.002,
  ethUsd: 2_000,
  change1h: 1,
  change24h: 2,
  volumeUsd: 300,
  trades: 4,
  liquidityUsd: 5_000,
  marketCapUsd: 1_000,
  createdAt: 1_780_000_000,
  logoUrl: 'https://coin-images.coingecko.com/coin.png',
}

const NO_TRAPS = { has: (_token: Address) => false }

function marketWith(prices: [secondsAgo: number, price: number][], hasHistory = true, traps = NO_TRAPS) {
  const series = new BarSeries()
  for (const [ago, price] of prices) series.add({ time: NOW - ago, order: NOW - ago, price, ethVolume: 1 })
  const history: SwapHistory = {
    series: (id) => (id === POOL ? series : undefined),
    trades: () => [],
    hasHistory: () => hasHistory,
    nameTraders: async () => {},
  }
  return new Market({ directory: { coins: [coin] }, history, traps, now: () => NOW })
}

const png = new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
const apiOf = (market: Market, download = async (_url: string) => png.clone()) =>
  createMarketApi({
    market,
    logos: new LogoStore({ urlOf: (address) => (address === TOKEN ? coin.logoUrl : undefined), download }),
    latestMood: () => ({ at: NOW, market: -40, coins: {} }),
    activity: () => undefined,
  })

test('tells the mood on X', async () => {
  const response = await apiOf(marketWith([[60, 0.004]])).request('/mood')
  assert.deepEqual(await response.json(), { at: NOW, market: -40, coins: {} })
})

test('the activity is null while it is still being read', async () => {
  const response = await apiOf(marketWith([[60, 0.004]])).request('/activity')
  assert.deepEqual([response.status, await response.json()], [200, null])
})

test('coins show the live price and what it did', () => {
  const [listed] = marketWith([[25 * HOUR, 0.001], [2 * HOUR, 0.002], [60, 0.004]]).coins()
  assert.equal(listed!.priceEth, 0.004)
  assert.equal(listed!.change24h, 300)
  assert.equal(listed!.change1h, 100)
  assert.equal(listed!.volumeUsd, 4_000)
  assert.equal(listed!.trades, 2)
  assert.equal(listed!.marketCapUsd, 2_000)
  assert.equal(listed!.hasLogo, true)
})

test('says which coins are traps', () => {
  assert.equal(marketWith([]).coins()[0]!.isTrap, false)
  assert.equal(marketWith([], true, { has: (token) => token === TOKEN }).coins()[0]!.isTrap, true)
})

test('figures of the list are used until our own history is complete', () => {
  const [listed] = marketWith([[60, 0.004]], false).coins()
  assert.deepEqual([listed!.priceEth, listed!.change1h, listed!.change24h, listed!.volumeUsd, listed!.trades], [0.004, 1, 2, 300, 4])
})

test('a coin nobody traded for a day changed by nothing', () => {
  const [listed] = marketWith([[30 * HOUR, 0.002]]).coins()
  assert.deepEqual([listed!.change1h, listed!.change24h, listed!.volumeUsd, listed!.trades], [0, 0, 0, 0])
})

test('the trend covers a day and ends at the live price', () => {
  const [listed] = marketWith([[30 * HOUR, 0.001], [60, 0.004]]).coins()
  assert.equal(listed!.trend.length, 25)
  assert.equal(listed!.trend[0], 0.001)
  assert.equal(listed!.trend.at(-1), 0.004)
})

test('a pool answers with bars of the requested frame', async () => {
  const response = await apiOf(marketWith([[600, 1], [60, 2]])).request(`/pools/${POOL}?frame=1h`)
  assert.equal(response.status, 200)
  const { bars, trades } = (await response.json()) as { bars: unknown[]; trades: unknown[] }
  assert.equal(bars.length, 1)
  assert.deepEqual(trades, [])
})

test('unknown pools and frames are refused', async () => {
  const api = apiOf(marketWith([]))
  assert.equal((await api.request(`/pools/0x${'bb'.repeat(32)}?frame=1h`)).status, 404)
  assert.equal((await api.request(`/pools/${POOL}?frame=2h`)).status, 400)
  assert.equal((await api.request('/pools/nonsense?frame=1h')).status, 400)
})

test('logos come from our server, so nobody else learns which coin was opened', async () => {
  let downloads = 0
  const api = apiOf(marketWith([]), async () => {
    downloads++
    return png.clone()
  })
  for (let round = 0; round < 2; round++) {
    const response = await api.request(`/logos/${TOKEN}`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  }
  assert.equal(downloads, 1)
  assert.equal((await api.request(`/logos/0x${'22'.repeat(20)}`)).status, 404)
})

test('anything but a small picture from a known host is refused', async () => {
  const answers: Record<string, Response> = {
    'https://coin-images.coingecko.com/script.svg': new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
    'https://coin-images.coingecko.com/huge.png': new Response(new Uint8Array(2_000_000), { headers: { 'content-type': 'image/png' } }),
    'https://coin-images.coingecko.com/broken.png': new Response('', { status: 500, headers: { 'content-type': 'image/png' } }),
    'https://example.com/a.png': png.clone(),
    'http://169.254.169.254/latest': png.clone(),
  }
  for (const url of Object.keys(answers)) {
    const store = new LogoStore({ urlOf: () => url, download: async (asked) => answers[asked]! })
    assert.equal(await store.read(TOKEN), undefined, url)
  }
})

test('a picture of unknown size is only read up to the limit', async () => {
  let sent = 0
  const endless = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await new Promise(setImmediate)
      if (sent > 20_000_000) return controller.close()
      sent += 100_000
      controller.enqueue(new Uint8Array(100_000))
    },
  })
  const store = new LogoStore({
    urlOf: () => 'https://coin-images.coingecko.com/endless.png',
    download: async () => new Response(endless, { headers: { 'content-type': 'image/png' } }),
  })
  const gaveUp = new Promise((resolve) => setTimeout(resolve, 2_000, 'still reading').unref())
  assert.equal(await Promise.race([store.read(TOKEN), gaveUp]), undefined)
  assert.ok(sent < 1_500_000, `read ${sent} bytes`)
})

test('a listed coin whose swaps were not read yet is still being loaded, not unknown', async () => {
  const history: SwapHistory = { series: () => undefined, trades: () => [], hasHistory: () => false, nameTraders: async () => {} }
  const market = new Market({ directory: { coins: [coin] }, history, traps: NO_TRAPS, now: () => NOW })
  const response = await apiOf(market).request(`/pools/${POOL}?frame=1h`)
  assert.deepEqual(await response.json(), { bars: [], trades: [], isComplete: false })
})
