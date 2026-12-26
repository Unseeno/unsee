const SECONDS_PER_MINUTE = 60

/** One swap, reduced to what a chart needs. */
export interface Tick {
  /** Unix time in seconds. */
  time: number
  /** Grows with the position on the chain, so ticks can arrive in any order. */
  order: number
  price: number
  ethVolume: number
}

export interface Bar {
  time: number
  open: number
  high: number
  low: number
  close: number
  ethVolume: number
}

interface Minute extends Bar {
  firstOrder: number
  lastOrder: number
  trades: number
}

/** Price history of one pool, kept per minute. */
export class BarSeries {
  readonly #minutes = new Map<number, Minute>()
  /** The minutes in order of time, until a new one appears. */
  #sorted: Minute[] | undefined

  add({ time, order, price, ethVolume }: Tick): void {
    const start = startOf(time, SECONDS_PER_MINUTE)
    const minute = this.#minutes.get(start)
    if (!minute) {
      this.#minutes.set(start, {
        time: start,
        open: price,
        high: price,
        low: price,
        close: price,
        ethVolume,
        firstOrder: order,
        lastOrder: order,
        trades: 1,
      })
      this.#sorted = undefined
      return
    }
    if (order < minute.firstOrder) Object.assign(minute, { open: price, firstOrder: order })
    if (order > minute.lastOrder) Object.assign(minute, { close: price, lastOrder: order })
    minute.high = Math.max(minute.high, price)
    minute.low = Math.min(minute.low, price)
    minute.ethVolume += ethVolume
    minute.trades++
  }

  get lastPrice(): number | undefined {
    return this.#inOrder().at(-1)?.close
  }

  /** The latest bars, oldest first. Every bar opens where the one before it closed. */
  bars(frameSeconds: number, limit: number): Bar[] {
    const bars: Bar[] = []
    for (const minute of this.#inOrder()) {
      const time = startOf(minute.time, frameSeconds)
      const bar = bars.at(-1)
      if (bar?.time === time) {
        bar.high = Math.max(bar.high, minute.high)
        bar.low = Math.min(bar.low, minute.low)
        bar.close = minute.close
        bar.ethVolume += minute.ethVolume
        continue
      }
      const open = bar?.close ?? minute.open
      bars.push({
        time,
        open,
        high: Math.max(open, minute.high),
        low: Math.min(open, minute.low),
        close: minute.close,
        ethVolume: minute.ethVolume,
      })
    }
    return bars.slice(-limit)
  }

  /** The last price traded up to the minute of `time`. */
  priceAt(time: number): number | undefined {
    return this.#inOrder().findLast((minute) => minute.time <= time)?.close
  }

  totalsSince(time: number): { ethVolume: number; trades: number } {
    const totals = { ethVolume: 0, trades: 0 }
    for (const minute of this.#minutes.values()) {
      if (minute.time < time) continue
      totals.ethVolume += minute.ethVolume
      totals.trades += minute.trades
    }
    return totals
  }

  /** Forgets old minutes, but never the last one before `time`: it still sets the price at that moment. */
  dropBefore(time: number): void {
    const last = this.#inOrder().findLast((minute) => minute.time <= time)
    if (!last) return
    for (const start of this.#minutes.keys()) if (start < last.time) this.#minutes.delete(start)
    this.#sorted = undefined
  }

  #inOrder(): Minute[] {
    return (this.#sorted ??= [...this.#minutes.values()].sort((a, b) => a.time - b.time))
  }
}

function startOf(time: number, frameSeconds: number): number {
  return time - (time % frameSeconds)
}
