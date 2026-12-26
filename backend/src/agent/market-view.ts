import type { Trade } from '../market/market-index.ts'
import type { WireBar } from '../market/market.ts'

const MINUTE = 60
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const HOURS_SHOWN = 24
const RECENT_SHOWN = 24
const RECENT_STEP = 5 * MINUTE
const STRETCH_STEP = 15 * MINUTE
const STRETCH_SAMPLES = 16
/** Fewer say nothing about what is usual. */
const STRETCH_MIN_SAMPLES = 8

/** What an agent sees. Prices are percentages of the price at the start of its mission, because models misread tiny numbers. */
export interface MarketView {
  price: number
  /** In percent. Missing if the history does not reach that far back. */
  change: Record<'quarter' | 'hour' | 'fourHours' | 'day', number | undefined>
  dayLow: number
  dayHigh: number
  /** How far the price moves within an ordinary hour, in percent. */
  hourlySwing: number
  /**
   * Distance from the average of the last four hours, in usual moves. Beyond 1 in either direction the price has run
   * ahead of itself; `low` and `high` are the prices where that begins. `turn` says which way a stretched price just
   * turned back. Missing for young or motionless markets.
   */
  stretch: { now: number; low: number; high: number; turn: 'up' | 'down' | undefined } | undefined
  /** In ETH. */
  volume: { lastHour: number; usualHour: number }
  /** The latest trades. Missing if there were none. */
  pressure: { minutes: number; buyEth: number; sellEth: number; largestShare: number } | undefined
  /** Closing prices, oldest first: one per hour, and one per five minutes. */
  hourly: number[]
  recent: number[]
}

interface Observation {
  /** Five-minute bars, oldest first. Times without a trade have none. */
  bars: WireBar[]
  trades: Trade[]
  /** In ETH per whole token, like the bars. */
  startPrice: number
  /** Unix time in seconds. */
  now: number
}

export function observe({ bars, trades, startPrice, now }: Observation): MarketView {
  const last = bars.at(-1)
  if (!last) throw new Error('No prices to look at')
  const first = bars[0]![0]
  const relative = (price: number) => round((price / startPrice) * 100)
  const priceAt = (time: number) => bars.findLast((bar) => bar[0] <= time)?.[4]
  const changeSince = (seconds: number) => {
    const before = priceAt(last[0] - seconds)
    return before === undefined ? undefined : round((last[4] / before - 1) * 100)
  }
  const closesEvery = (step: number, count: number) =>
    Array.from({ length: count }, (_, index) => priceAt(last[0] - (count - 1 - index) * step))
      .filter((price) => price !== undefined)
      .map(relative)

  const samples = Array.from({ length: STRETCH_SAMPLES }, (_, index) => priceAt(now - (STRETCH_SAMPLES - 1 - index) * STRETCH_STEP))
    .filter((price) => price !== undefined)
    .map((price) => (price / startPrice) * 100)

  // The price from before still held when the day began.
  const dayStart = Math.max(0, bars.findLastIndex(([time]) => time <= now - DAY))
  const lastDay = bars.slice(dayStart)
  const hourly = closesEvery(HOUR, HOURS_SHOWN)
  const volumeSince = (time: number) => bars.reduce((sum, bar) => (bar[0] >= time ? sum + bar[5] : sum), 0)
  const lastHour = volumeSince(now - HOUR)
  const hoursBefore = Math.max(1, (now - HOUR - Math.max(first, now - DAY)) / HOUR)

  return {
    price: relative(last[4]),
    change: { quarter: changeSince(15 * MINUTE), hour: changeSince(HOUR), fourHours: changeSince(4 * HOUR), day: changeSince(DAY) },
    dayLow: relative(Math.min(...lastDay.map((bar) => bar[3]))),
    dayHigh: relative(Math.max(...lastDay.map((bar) => bar[2]))),
    hourlySwing: averageMove(hourly),
    stretch: stretchOf(samples),
    volume: { lastHour: round(lastHour), usualHour: round((volumeSince(now - DAY) - lastHour) / hoursBefore) },
    pressure: pressureOf(trades, now),
    hourly,
    recent: closesEvery(RECENT_STEP, RECENT_SHOWN),
  }
}

function stretchOf(prices: number[]): MarketView['stretch'] {
  const latest = distanceFromAverage(prices)
  if (!latest) return undefined
  const { distance, average, usualMove } = latest
  const before = distanceFromAverage(prices.slice(0, -1))?.distance ?? 0
  const step = prices.at(-1)! - prices.at(-2)!
  return {
    now: round(distance),
    low: round(average * (1 - usualMove)),
    high: round(average * (1 + usualMove)),
    turn: before < -1 && step > 0 ? 'up' : before > 1 && step < 0 ? 'down' : undefined,
  }
}

function distanceFromAverage(prices: number[]) {
  if (prices.length < STRETCH_MIN_SAMPLES) return undefined
  const weight = 2 / (STRETCH_SAMPLES + 1)
  const average = prices.reduce((mean, price) => mean + weight * (price - mean))
  const moves = prices.slice(1).map((price, index) => price / prices[index]! - 1)
  const usualMove = Math.sqrt(moves.reduce((sum, move) => sum + move ** 2, 0) / moves.length)
  if (usualMove === 0) return undefined
  return { distance: (prices.at(-1)! / average - 1) / usualMove, average, usualMove }
}

function pressureOf(trades: Trade[], now: number): MarketView['pressure'] {
  if (trades.length === 0) return undefined
  const total = (side: Trade['side']) => trades.reduce((sum, trade) => (trade.side === side ? sum + trade.eth : sum), 0)
  const [buyEth, sellEth] = [total('buy'), total('sell')]
  return {
    minutes: Math.max(1, Math.round((now - Math.min(...trades.map(({ time }) => time))) / MINUTE)),
    buyEth: round(buyEth),
    sellEth: round(sellEth),
    largestShare: Math.round((Math.max(...trades.map(({ eth }) => eth)) / (buyEth + sellEth)) * 100),
  }
}

function averageMove(closes: number[]): number {
  if (closes.length < 2) return 0
  const moves = closes.slice(1).map((close, index) => Math.abs(close / closes[index]! - 1) * 100)
  return round(moves.reduce((sum, move) => sum + move, 0) / moves.length)
}

/** Three significant digits below 100, one decimal above. More would only distract the model. */
function round(value: number): number {
  return Math.abs(value) >= 100 ? Number(value.toFixed(1)) : Number(value.toPrecision(3))
}
