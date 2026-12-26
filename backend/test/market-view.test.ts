import assert from 'node:assert/strict'
import { test } from 'node:test'
import { observe } from '../src/agent/market-view.ts'
import type { WireBar } from '../src/market/market.ts'

const NOW = 1_800_000_000
const MINUTE = 60

/** Five-minute bars, oldest first. A missing price means that nobody traded. */
function bars(prices: (number | undefined)[], ethVolume = 1): WireBar[] {
  const start = NOW - prices.length * 5 * MINUTE
  return prices.flatMap((price, index): WireBar[] =>
    price === undefined ? [] : [[start + index * 5 * MINUTE, price, price, price, price, ethVolume]],
  )
}

test('prices are told as a percentage of the price at the start of the mission', () => {
  const view = observe({ bars: bars([2, 2, 3]), trades: [], startPrice: 2, now: NOW })
  assert.equal(view.price, 150)
  assert.equal(view.recent.at(-1), 150)
})

test('says how the price moved, also across quiet times', () => {
  const day = Array.from({ length: 24 * 12 + 1 }, (_, index) => (index === 0 ? 1 : index < 276 ? undefined : 2))
  const view = observe({ bars: bars(day), trades: [], startPrice: 1, now: NOW })
  assert.equal(view.change.day, 100)
  assert.equal(view.change.quarter, 0)
  assert.deepEqual([view.dayLow, view.dayHigh], [100, 200])
})

test('leaves out changes that reach further back than the history', () => {
  const view = observe({ bars: bars([1, 1, 1, 1, 2]), trades: [], startPrice: 1, now: NOW })
  assert.equal(view.change.quarter, 100)
  assert.equal(view.change.day, undefined)
})

test('compares the last hour of trading with an ordinary one', () => {
  const quiet = bars(Array.from({ length: 36 }, () => 1), 1)
  const busy = quiet.map((bar, index): WireBar => (index >= 24 ? [bar[0], 1, 1, 1, 1, 5] : bar))
  const view = observe({ bars: busy, trades: [], startPrice: 1, now: NOW })
  assert.equal(view.volume.lastHour, 60)
  assert.equal(view.volume.usualHour, 12)
})

test('weighs buyers against sellers', () => {
  const trade = (side: 'buy' | 'sell', eth: number, ago: number) => ({ hash: '0x' as const, side, eth, tokens: 1, price: 1, time: NOW - ago })
  const trades = [trade('sell', 3, MINUTE), trade('buy', 1, 10 * MINUTE)]
  const view = observe({ bars: bars([1]), trades, startPrice: 1, now: NOW })
  assert.deepEqual(view.pressure, { minutes: 10, buyEth: 1, sellEth: 3, largestShare: 75 })
})

test('measures how far the price is stretched from its recent average', () => {
  const wobble = Array.from({ length: 72 }, (_, index) => (Math.floor(index / 3) % 2 === 0 ? 1 : 1.01))
  const calm = observe({ bars: bars(wobble), trades: [], startPrice: 1, now: NOW }).stretch!
  assert.ok(Math.abs(calm.now) < 1, String(calm.now))
  assert.ok(calm.low < 100 && calm.high > 101)

  const crash = observe({ bars: bars([...wobble, 0.9]), trades: [], startPrice: 1, now: NOW }).stretch!
  assert.ok(crash.now < -1, String(crash.now))
  assert.ok(crash.low > 90)
})

test('notices when a stretched price turns back', () => {
  const wobble = Array.from({ length: 72 }, (_, index) => (Math.floor(index / 3) % 2 === 0 ? 1 : 1.01))
  const turnAfter = (before: number, latest: number) =>
    observe({ bars: bars([...wobble, before, before, before, latest, latest]), trades: [], startPrice: 1, now: NOW }).stretch!.turn
  assert.equal(turnAfter(0.9, 0.92), 'up')
  assert.equal(turnAfter(0.9, 0.88), undefined, 'still falling')
  assert.equal(turnAfter(1.12, 1.1), 'down')
  assert.equal(turnAfter(1, 1.01), undefined, 'never stretched')
})

test('says nothing about stretch without enough history, and none in a market that stands still', () => {
  assert.equal(observe({ bars: bars([1, 1, 2]), trades: [], startPrice: 1, now: NOW }).stretch, undefined)
  assert.equal(observe({ bars: bars(Array.from({ length: 72 }, () => 1)), trades: [], startPrice: 1, now: NOW }).stretch, undefined)
})

test('refuses to look at a market without prices', () => {
  assert.throws(() => observe({ bars: [], trades: [], startPrice: 1, now: NOW }), { message: 'No prices to look at' })
})
