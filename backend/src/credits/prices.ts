import { isAddressEqual, zeroAddress, type Address, type Hex } from 'viem'
import { ETH_USD_POOL_ID, STABLECOINS } from '../chain/addresses.ts'
import { poolIdOf, type PoolKey } from '../chain/pools.ts'
import { AppError } from '../errors.ts'

const WINDOW_MS = 10 * 60_000

interface PriceFeedOptions {
  readSqrtPrice: (poolId: Hex) => Promise<bigint>
  /** ETH pool of the project token. Missing until the token has launched. */
  projectPool?: PoolKey
  /** How long a pool must be watched before its price counts. */
  warmUpMs: number
  now?: () => number
}

interface Sample {
  time: number
  poolId: Hex
  sqrtPrice: bigint
}

/**
 * Prices credits from Uniswap pools. It charges the highest amount seen in the last ten minutes,
 * so pushing a pool price up for a moment does not buy cheap credits. After a start or a gap it has
 * no such history, so it refuses ETH and the project token until the warm-up is over.
 */
export class PriceFeed {
  readonly #options: PriceFeedOptions
  readonly #now: () => number
  #samples: Sample[] = []
  readonly #watchedSince = new Map<Hex, number>()

  constructor(options: PriceFeedOptions) {
    this.#options = options
    this.#now = options.now ?? Date.now
  }

  /** Call regularly, for example once a minute. */
  async sample(): Promise<void> {
    const { projectPool } = this.#options
    await this.#highestSqrtPrice(ETH_USD_POOL_ID)
    if (projectPool) await this.#highestSqrtPrice(poolIdOf(projectPool))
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
    const sqrtPrice = await this.#highestSqrtPrice(poolId)
    if (this.#now() - this.#watchedSince.get(poolId)! < this.#options.warmUpMs) {
      throw new AppError(503, 'PRICES_NOT_READY', 'Prices are being collected. Try again in a few minutes or pay with a stablecoin')
    }
    return sqrtPrice
  }

  async #highestSqrtPrice(poolId: Hex): Promise<bigint> {
    const current = { time: this.#now(), poolId, sqrtPrice: await this.#options.readSqrtPrice(poolId) }
    this.#samples = this.#samples.filter((sample) => sample.time > current.time - WINDOW_MS)
    if (!this.#samples.some((sample) => sample.poolId === poolId)) this.#watchedSince.set(poolId, current.time)
    this.#samples.push(current)
    return this.#samples
      .filter((sample) => sample.poolId === poolId)
      .reduce((highest, { sqrtPrice }) => (sqrtPrice > highest ? sqrtPrice : highest), 0n)
  }
}

/** Raw currency0 to raw currency1. */
function convert(amount: bigint, sqrtPrice: bigint): bigint {
  return (amount * sqrtPrice ** 2n) / 2n ** 192n
}
