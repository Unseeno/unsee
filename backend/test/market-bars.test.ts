import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BarSeries, type Tick } from '../src/market/bars.ts'

const MINUTE = 60
const START = 1_790_000_040 - (1_790_000_040 % 3_600)

const tick = (secondsIn: number, price: number, ethVolume = 1): Tick => ({
  time: START + secondsIn,
  /** One swap per second keeps the order equal to the time. */
  order: secondsIn,
  price,
  ethVolume,
})

function seriesOf(...ticks: Tick[]): BarSeries {
  const series = new BarSeries()
  for (const each of ticks) series.add(each)
  return series
}

test('swaps within a minute become one bar', () => {
  const series = seriesOf(tick(0, 10), tick(10, 14), tick(20, 8), tick(30, 11, 2))
  assert.deepEqual(series.bars(MINUTE, 10), [{ time: START, open: 10, high: 14, low: 8, close: 11, ethVolume: 5 }])
})

test('the order in which history arrives does not change a bar', () => {
  const ticks = [tick(0, 10), tick(10, 14), tick(20, 8), tick(70, 9)]
  assert.deepEqual(seriesOf(...ticks.toReversed()).bars(MINUTE, 10), seriesOf(...ticks).bars(MINUTE, 10))
})

test('a bar opens where the one before it closed', () => {
  const [, second] = seriesOf(tick(0, 10), tick(70, 12), tick(80, 13)).bars(MINUTE, 10)
  assert.deepEqual(second, { time: START + MINUTE, open: 10, high: 13, low: 10, close: 13, ethVolume: 2 })
})

test('minutes add up to longer frames', () => {
  const series = seriesOf(tick(0, 10), tick(200, 20), tick(290, 15), tick(310, 16))
  assert.deepEqual(series.bars(5 * MINUTE, 10), [
    { time: START, open: 10, high: 20, low: 10, close: 15, ethVolume: 3 },
    { time: START + 300, open: 15, high: 16, low: 15, close: 16, ethVolume: 1 },
  ])
})

test('only the latest bars are returned, still opening at the previous close', () => {
  const series = seriesOf(tick(0, 10), tick(60, 11), tick(120, 12))
  assert.deepEqual(
    series.bars(MINUTE, 1).map(({ open, close }) => [open, close]),
    [[11, 12]],
  )
})

test('the price at a moment is the last one traded before it', () => {
  const series = seriesOf(tick(0, 10), tick(65, 12), tick(600, 20))
  assert.equal(series.priceAt(START + 300), 12)
  assert.equal(series.priceAt(START - 1), undefined)
  assert.equal(series.lastPrice, 20)
})

test('totals count volume and trades from a moment on', () => {
  const series = seriesOf(tick(0, 10, 1), tick(120, 12, 2), tick(180, 12, 3))
  assert.deepEqual(series.totalsSince(START + 120), { ethVolume: 5, trades: 2 })
})

test('old minutes are dropped, except the one that still sets the price', () => {
  const series = seriesOf(tick(0, 10), tick(120, 11), tick(600, 12))
  series.dropBefore(START + 300)
  assert.equal(series.bars(MINUTE, 10).length, 2)
  assert.equal(series.priceAt(START + 300), 11)
})

test('an empty series has nothing to show', () => {
  const series = new BarSeries()
  assert.deepEqual(series.bars(MINUTE, 10), [])
  assert.equal(series.lastPrice, undefined)
})
