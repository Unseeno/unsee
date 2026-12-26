import type { Address, Hex } from 'viem'
import type { BarSeries } from './bars.ts'
import type { Coin } from './coin-directory.ts'
import type { Trade } from './market-index.ts'

const HOUR = 3_600
const DAY = 24 * HOUR
const BARS_SHOWN = 500

export const FRAMES = { '1m': 60, '5m': 300, '15m': 900, '1h': HOUR, '4h': 4 * HOUR } as const
export type Frame = keyof typeof FRAMES

export interface ListedCoin extends Omit<Coin, 'logoUrl'> {
  hasLogo: boolean
  /** Whoever buys it cannot sell it, or loses most of the money doing so. */
  isTrap: boolean
  /** Hourly prices of the last day, ending with the current one. Shorter for young coins. */
  trend: number[]
}

/** Time, open, high, low, close and volume in ETH. */
export type WireBar = [time: number, open: number, high: number, low: number, close: number, ethVolume: number]

export interface PoolView {
  bars: WireBar[]
  trades: Trade[]
  /** False while older bars are still being read from the chain. */
  isComplete: boolean
}

export interface SwapHistory {
  series(id: Hex): BarSeries | undefined
  trades(id: Hex): Trade[]
  hasHistory(id: Hex): boolean
  nameTraders(id: Hex): Promise<void>
}

interface MarketOptions {
  directory: { readonly coins: Coin[] }
  history: SwapHistory
  traps: { has(token: Address): boolean }
  /** Unix time in seconds. */
  now?: () => number
}

/** What the trading screen shows: the list of coins, brought up to date with the swaps we read ourselves. */
export class Market {
  readonly #directory: MarketOptions['directory']
  readonly #history: SwapHistory
  readonly #traps: MarketOptions['traps']
  readonly #now: () => number

  constructor({ directory, history, traps, now = () => Math.floor(Date.now() / 1_000) }: MarketOptions) {
    this.#directory = directory
    this.#history = history
    this.#traps = traps
    this.#now = now
  }

  coins(): ListedCoin[] {
    return this.#directory.coins.map((coin) => this.#bringUpToDate(coin))
  }

  pool(id: Hex, frame: Frame): PoolView | undefined {
    const series = this.#history.series(id)
    if (!series) return this.#directory.coins.some(({ poolId }) => poolId === id) ? { bars: [], trades: [], isComplete: false } : undefined
    // The names appear in the next answer. Waiting for them would hold up the price.
    void this.#history.nameTraders(id)
    return {
      bars: series
        .bars(FRAMES[frame], BARS_SHOWN)
        .map(({ time, open, high, low, close, ethVolume }) => [time, open, high, low, close, ethVolume]),
      trades: this.#history.trades(id),
      isComplete: this.#history.hasHistory(id),
    }
  }

  logoUrl(address: Address): string | undefined {
    return this.#directory.coins.find((coin) => coin.address === address)?.logoUrl
  }

  #bringUpToDate({ logoUrl, ...coin }: Coin): ListedCoin {
    const now = this.#now()
    const series = this.#history.series(coin.poolId)
    const priceEth = series?.lastPrice ?? coin.priceEth
    const live = {
      ...coin,
      priceEth,
      marketCapUsd: coin.marketCapUsd * (priceEth / coin.priceEth),
      hasLogo: logoUrl !== undefined,
      isTrap: this.#traps.has(coin.address),
      trend: Array.from({ length: 25 }, (_, hour) => series?.priceAt(now - (24 - hour) * HOUR)).filter((price) => price !== undefined),
    }
    if (!series || !this.#history.hasHistory(coin.poolId)) return live

    const { ethVolume, trades } = series.totalsSince(now - DAY)
    const changeSince = (time: number) => {
      const before = series.priceAt(time)
      return before === undefined ? undefined : Number(((priceEth / before - 1) * 100).toFixed(2))
    }
    return {
      ...live,
      trades,
      volumeUsd: ethVolume * coin.ethUsd,
      change1h: changeSince(now - HOUR) ?? coin.change1h,
      change24h: changeSince(now - DAY) ?? coin.change24h,
    }
  }
}
