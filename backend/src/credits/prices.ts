import type { DatabaseSync } from 'node:sqlite'
import { isAddressEqual, zeroAddress, type Address, type Hex } from 'viem'
import { ETH_USD_POOL_ID, STABLECOINS } from '../chain/addresses.ts'
import { poolIdOf, type PoolKey } from '../chain/pools.ts'
import { AppError } from '../errors.ts'

const WINDOW_MS = 10 * 60_000
/** Samples come every minute. After a longer silence nobody knows what the price did meanwhile. */
const LONGEST_GAP_MS = 3 * 60_000

interface PriceFeedOptions {
  db: DatabaseSync
  readSqrtPrice: (poolId: Hex) => Promise<bigint>
  /** ETH pool of the project token. Missing until the token has launched. */
  projectPool?: PoolKey
  /** How long a pool must be watched before its price counts. */
  warmUpMs: number
  now?: () => number
}

interface Sample {
  sqrtPrice: bigint
  /** The start of the unbroken history that this sample belongs to. */
  watchedSince: number
}

interface SampleRow {
  time: number
  watched_since: number
  sqrt_price: string
}

/**
 * Prices credits from Uniswap pools. It charges the highest amount seen in the last ten minutes,
 * so pushing a pool price up for a moment does not buy cheap credits. The samples survive a quick
 * restart. After a longer gap it refuses ETH and the project token until the warm-up is over.
 */
export class PriceFeed {
  readonly #options: PriceFeedOptions
  readonly #now: () => number

  constructor(options: PriceFeedOptions) {
    this.#options = options
    this.#now = options.now ?? Date.now
  }

  /** Call regularly, for example once a minute. */
  async sample(): Promise<void> {
    const { projectPool } = this.#options
    await this.#recentSamples(ETH_USD_POOL_ID)
    if (projectPool) await this.#recentSamples(poolIdOf(projectPool))
  }

  /** Raw amount of `asset` worth `micros` millionths of a dollar, or undefined if it is not accepted. */
  async amountFor(asset: Address, micros: number): Promise<bigint | undefined> {
    const { projectPool } = this.#options
    // One raw unit of a 6-decimal stablecoin is one micro-dollar.
    if (STABLECOINS.some((stablecoin) => isAddressEqual(stablecoin, asset))) return BigInt(micros)

    const isEth = isAddressEqual(asset, zeroAddress)
    const isProjectToken = projectPool !== undefined && isAddressEqual(asset, projectPool.currency1)
    if (!isEth && !isProjectToken) return undefined

    const wei = convert(BigInt(micros), await this.#settledSqrtPrice(ETH_USD_POOL_ID))
    return isEth ? wei : convert(wei, await this.#settledSqrtPrice(poolIdOf(projectPool!)))
  }

  async #settledSqrtPrice(poolId: Hex): Promise<bigint> {
    const samples = await this.#recentSamples(poolId)
    if (this.#now() - samples.at(-1)!.watchedSince < this.#options.warmUpMs) {
      throw new AppError(503, 'PRICES_NOT_READY', 'Prices are being collected. Try again in a few minutes or pay with a stablecoin')
    }
    return samples.reduce((highest, { sqrtPrice }) => (sqrtPrice > highest ? sqrtPrice : highest), 0n)
  }

  /** Takes a sample and returns it after those of the last ten minutes. */
  async #recentSamples(poolId: Hex): Promise<Sample[]> {
    const { db, readSqrtPrice } = this.#options
    const sqrtPrice = await readSqrtPrice(poolId)
    const time = this.#now()
    db.prepare('DELETE FROM price_samples WHERE time <= ?').run(time - WINDOW_MS)
    const rows = db.prepare('SELECT time, watched_since, sqrt_price FROM price_samples WHERE pool_id = ? ORDER BY time').all(poolId) as unknown as SampleRow[]
    const newest = rows.at(-1)
    const watchedSince = newest && time - newest.time <= LONGEST_GAP_MS ? newest.watched_since : time
    db.prepare('INSERT INTO price_samples (pool_id, time, watched_since, sqrt_price) VALUES (?, ?, ?, ?)').run(poolId, time, watchedSince, String(sqrtPrice))
    return [...rows.map((row) => ({ sqrtPrice: BigInt(row.sqrt_price), watchedSince: row.watched_since })), { sqrtPrice, watchedSince }]
  }
}

/** Raw currency0 to raw currency1. */
function convert(amount: bigint, sqrtPrice: bigint): bigint {
  return (amount * sqrtPrice ** 2n) / 2n ** 192n
}
