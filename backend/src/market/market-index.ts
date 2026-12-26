import type { Address, Hex } from 'viem'
import { swapEvent } from '../chain/abis.ts'
import type { InkClient } from '../chain/client.ts'
import { BarSeries } from './bars.ts'

const LARGEST_RANGE = 10_000
const SMALLEST_RANGE = 500
/** Successful reads in a row before a larger range is tried again. */
const READS_BEFORE_GROWTH = 10
const HISTORY_READS_PER_SYNC = 3
const SECONDS_BETWEEN_CLEANUPS = 3_600
const TRADES_KEPT = 40
/** Bots send streams of trades worth less than this. They count for the chart, but would crowd out everything else. */
const SMALLEST_TRADE_ETH = 0.0005
const TRADERS_KEPT = 10_000
const BREAK_AFTER_FAILED_LOOKUP_MS = 30_000
/** More than any block holds, so block number and log index fit into one number. */
const LOGS_PER_BLOCK = 100_000

export interface TrackedPool {
  id: Hex
  /** Decimals of the token that trades against ETH. */
  decimals: number
}

export interface Trade {
  hash: Hex
  time: number
  side: 'buy' | 'sell'
  eth: number
  tokens: number
  /** Pool price right after the trade, in ETH per whole token. */
  price: number
  /** The wallet that sent the transaction. Missing until it has been looked up. */
  trader?: Address | undefined
}

/** What one transaction did in a pool, seen from the wallet that sent it. */
interface PoolTransaction {
  hash: Hex
  order: number
  time: number
  /** Negative when ETH came in. */
  ethPaid: number
  /** Negative when tokens went out. */
  tokensReceived: number
  price: number
}

interface Pool extends TrackedPool {
  series: BarSeries
  transactions: PoolTransaction[]
  isRead: boolean
}

interface Backlog {
  pools: Pool[]
  from: number
  to: number
}

interface MarketIndexOptions {
  client: InkClient
  poolManager: Address
  confirmations: number
  historySeconds: number
}

/** Follows the swaps of ETH pools and keeps their price history in memory. Everything in here is public. */
export class MarketIndex {
  readonly #options: MarketIndexOptions
  readonly #pools = new Map<Hex, Pool>()
  readonly #traders = new Map<Hex, Address>()
  readonly #lookups = new Set<Hex>()
  #nextLookup = 0
  #backlogs: Backlog[] = []
  /** The first block that was not read yet. Missing while no pool is followed. */
  #nextBlock: number | undefined
  #range = LARGEST_RANGE
  #readsInARow = 0
  #nextCleanup = 0
  /** Ink produces exactly one block per second, so one known block dates all others. */
  #genesisTime = 0

  constructor(options: MarketIndexOptions) {
    this.#options = options
  }

  /** Replaces the list of pools to follow. Pools that stay keep their history. */
  track(pools: TrackedPool[]): void {
    const wanted = new Set(pools.map(({ id }) => id))
    for (const id of this.#pools.keys()) if (!wanted.has(id)) this.#pools.delete(id)
    for (const { id, decimals } of pools) {
      if (!this.#pools.has(id)) this.#pools.set(id, { id, decimals, series: new BarSeries(), transactions: [], isRead: false })
    }
  }

  get isComplete(): boolean {
    return this.#backlogs.length === 0 && [...this.#pools.values()].every(({ isRead }) => isRead)
  }

  /** Whether the past of this pool has been read as well. */
  hasHistory(id: Hex): boolean {
    const pool = this.#pools.get(id)
    return pool !== undefined && pool.isRead && !this.#backlogs.some(({ pools }) => pools.includes(pool))
  }

  series(id: Hex): BarSeries | undefined {
    return this.#pools.get(id)?.series
  }

  /** The latest trades, newest first. */
  trades(id: Hex): Trade[] {
    const transactions = this.#pools.get(id)?.transactions ?? []
    return transactions.map(({ hash, time, ethPaid, tokensReceived, price }) => ({
      hash,
      time,
      side: ethPaid > 0 ? 'buy' : 'sell',
      eth: Math.abs(ethPaid),
      tokens: Math.abs(tokensReceived),
      price,
      trader: this.#traders.get(hash),
    }))
  }

  /** Reads what is new, then a piece of the history that is still missing. */
  async sync(): Promise<void> {
    const head = await this.#options.client.getBlock()
    const lastBlock = Number(head.number) - this.#options.confirmations
    this.#genesisTime = Number(head.timestamp) - Number(head.number)
    this.#welcomeNewPools(lastBlock)
    await this.#readNewBlocks(lastBlock)
    for (let reads = 0; reads < HISTORY_READS_PER_SYNC && this.#backlogs.length > 0; reads++) await this.#readHistory()
    this.#cleanUp(Number(head.timestamp))
  }

  /** Looks up who sent the trades that are on display. After a failure the node gets a break. */
  async nameTraders(id: Hex): Promise<void> {
    if (Date.now() < this.#nextLookup) return
    const unknown = (this.#pools.get(id)?.transactions ?? []).filter(
      ({ hash }) => !this.#traders.has(hash) && !this.#lookups.has(hash),
    )
    await Promise.all(
      unknown.map(async ({ hash }) => {
        this.#lookups.add(hash)
        try {
          const { from } = await this.#options.client.getTransaction({ hash })
          this.#traders.set(hash, from)
        } catch {
          this.#nextLookup = Date.now() + BREAK_AFTER_FAILED_LOOKUP_MS
        } finally {
          this.#lookups.delete(hash)
        }
      }),
    )
    for (const hash of this.#traders.keys()) {
      if (this.#traders.size <= TRADERS_KEPT) break
      this.#traders.delete(hash)
    }
  }

  #welcomeNewPools(lastBlock: number): void {
    const pools = [...this.#pools.values()]
    if (!pools.some(({ isRead }) => isRead)) this.#nextBlock = undefined
    const newcomers = pools.filter(({ isRead }) => !isRead)
    if (newcomers.length === 0) return
    this.#nextBlock ??= lastBlock + 1
    this.#backlogs.push({
      pools: newcomers,
      from: Math.max(0, this.#nextBlock - this.#options.historySeconds),
      to: this.#nextBlock - 1,
    })
    for (const pool of newcomers) pool.isRead = true
  }

  async #readNewBlocks(lastBlock: number): Promise<void> {
    const pools = [...this.#pools.values()].filter(({ isRead }) => isRead)
    if (pools.length === 0) return
    while (this.#nextBlock! <= lastBlock) {
      const from = this.#nextBlock!
      const to = await this.#withRange(async (range) => {
        const last = Math.min(from + range - 1, lastBlock)
        await this.#read(pools, from, last)
        return last
      }, lastBlock - from + 1)
      this.#nextBlock = to + 1
    }
  }

  /** History is read backwards and for all pools in turn, so the part that matters most arrives first. */
  async #readHistory(): Promise<void> {
    this.#backlogs.sort((a, b) => b.to - a.to)
    const backlog = this.#backlogs[0]!
    const pools = backlog.pools.filter((pool) => this.#pools.get(pool.id) === pool)
    if (pools.length > 0) {
      const first = await this.#withRange(async (range) => {
        const start = Math.max(backlog.from, backlog.to - range + 1)
        await this.#read(pools, start, backlog.to)
        return start
      }, backlog.to - backlog.from + 1)
      backlog.to = first - 1
    }
    if (pools.length === 0 || backlog.to < backlog.from) this.#backlogs.shift()
  }

  /** Nodes limit how many blocks and events one query may cover. Finds a size the node accepts. */
  async #withRange<T>(read: (range: number) => Promise<T>, blocksLeft: number): Promise<T> {
    for (;;) {
      try {
        const result = await read(this.#range)
        if (++this.#readsInARow >= READS_BEFORE_GROWTH) {
          this.#range = Math.min(this.#range * 2, LARGEST_RANGE)
          this.#readsInARow = 0
        }
        return result
      } catch (error) {
        this.#readsInARow = 0
        if (Math.min(this.#range, blocksLeft) <= SMALLEST_RANGE) throw error
        this.#range = Math.max(SMALLEST_RANGE, Math.floor(Math.min(this.#range, blocksLeft) / 2))
      }
    }
  }

  async #read(pools: Pool[], from: number, to: number): Promise<void> {
    const logs = await this.#options.client.getLogs({
      address: this.#options.poolManager,
      event: swapEvent,
      args: { id: pools.map(({ id }) => id) },
      fromBlock: BigInt(from),
      toBlock: BigInt(to),
      strict: true,
    })
    const byId = new Map(pools.map((pool) => [pool.id, pool]))
    const touched = new Set<Pool>()
    for (const { args, blockNumber, logIndex, transactionHash } of logs) {
      const pool = byId.get(args.id)
      // A swap without an amount can leave an empty pool at any price.
      if (!pool || args.amount0 === 0n || args.amount1 === 0n) continue
      const order = Number(blockNumber) * LOGS_PER_BLOCK + logIndex
      const time = this.#genesisTime + Number(blockNumber)
      const price = ethPerToken(args.sqrtPriceX96, pool.decimals)
      // The event counts from the trader's side: what they pay is negative.
      const ethPaid = -Number(args.amount0) / 1e18
      const tokensReceived = Number(args.amount1) / 10 ** pool.decimals
      pool.series.add({ time, order, price, ethVolume: Math.abs(ethPaid) })
      addSwap(pool.transactions, { hash: transactionHash, order, time, ethPaid, tokensReceived, price })
      touched.add(pool)
    }
    for (const pool of touched) {
      pool.transactions = pool.transactions
        .filter(({ ethPaid }) => Math.abs(ethPaid) >= SMALLEST_TRADE_ETH)
        .sort((a, b) => b.order - a.order)
        .slice(0, TRADES_KEPT)
    }
  }

  #cleanUp(now: number): void {
    if (now < this.#nextCleanup) return
    this.#nextCleanup = now + SECONDS_BETWEEN_CLEANUPS
    for (const { series } of this.#pools.values()) series.dropBefore(now - this.#options.historySeconds)
  }
}

/**
 * Routers split one order over several swaps, and some tokens buy themselves back while a holder sells.
 * People think of a transaction as one trade, so only its balance counts.
 */
function addSwap(transactions: PoolTransaction[], swap: PoolTransaction): void {
  const known = transactions.find(({ hash }) => hash === swap.hash)
  if (!known) {
    transactions.push(swap)
    return
  }
  known.ethPaid += swap.ethPaid
  known.tokensReceived += swap.tokensReceived
  if (swap.order > known.order) Object.assign(known, { order: swap.order, price: swap.price })
}

/** Good for charts. Orders use the exact `priceInEth`. */
function ethPerToken(sqrtPriceX96: bigint, decimals: number): number {
  const sqrtPrice = Number(sqrtPriceX96) / 2 ** 96
  return 10 ** (decimals - 18) / sqrtPrice ** 2
}
