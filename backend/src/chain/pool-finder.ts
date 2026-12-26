import { isAddressEqual, isHash, zeroAddress, type Address } from 'viem'
import { AppError } from '../errors.ts'
import { poolManagerAbi } from './abis.ts'
import type { InkClient } from './client.ts'
import type { PoolKey } from './pools.ts'

/** Ink's RPC refuses log queries over more than 1,000 blocks. */
const SEARCH_RADIUS = 450n
const MAX_CANDIDATES = 5
const MAX_REMEMBERED = 10_000
/** A deeper pool can open at any time. */
const REMEMBER_MS = 10 * 60_000

/** The part of a DexScreener listing used here. Uniswap v4 pairs have a pool id instead of an address. */
export interface ListedPair {
  pairAddress: string
  pairCreatedAt?: number
  liquidity?: { usd?: number }
}

interface PoolFinderOptions {
  client: InkClient
  poolManager: Address
  listPairs: (token: Address) => Promise<ListedPair[]>
  now?: () => number
}

/** Finds the settings of a token's ETH pool, which traders need for an order but rarely know. */
export class PoolFinder {
  readonly #options: PoolFinderOptions
  readonly #now: () => number
  readonly #found = new Map<string, { key: PoolKey; at: number }>()

  constructor(options: PoolFinderOptions) {
    this.#options = options
    this.#now = options.now ?? Date.now
  }

  async find(token: Address): Promise<PoolKey> {
    const known = this.#found.get(token.toLowerCase())
    if (known && this.#now() < known.at + REMEMBER_MS) return known.key

    const pairs = await this.#options.listPairs(token)
    const candidates = pairs
      .filter((pair) => isHash(pair.pairAddress) && pair.pairCreatedAt)
      .toSorted((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))
      .slice(0, MAX_CANDIDATES)
    for (const pair of candidates) {
      const key = await this.#readKey(pair)
      if (key && isAddressEqual(key.currency0, zeroAddress) && isAddressEqual(key.currency1, token)) {
        if (this.#found.size >= MAX_REMEMBERED) this.#found.clear()
        this.#found.set(token.toLowerCase(), { key, at: this.#now() })
        return key
      }
    }
    throw new AppError(404, 'NO_ETH_POOL', 'This token has no Uniswap v4 pool against ETH on Ink')
  }

  /** The listing only says when the pool was created. The event from that moment has its settings. */
  async #readKey({ pairAddress, pairCreatedAt }: ListedPair): Promise<PoolKey | undefined> {
    const { client, poolManager } = this.#options
    const { number, timestamp } = await client.getBlock()
    // Ink produces one block per second.
    const createdAt = number - (timestamp - BigInt(Math.floor(pairCreatedAt! / 1_000)))
    if (createdAt < 0n) return undefined
    const [event] = await client.getContractEvents({
      address: poolManager,
      abi: poolManagerAbi,
      eventName: 'Initialize',
      args: { id: pairAddress as `0x${string}` },
      fromBlock: createdAt > SEARCH_RADIUS ? createdAt - SEARCH_RADIUS : 0n,
      // Ink refuses to search blocks that do not exist yet, which matters for coins that just launched.
      toBlock: createdAt + SEARCH_RADIUS < number ? createdAt + SEARCH_RADIUS : number,
      strict: true,
    })
    if (!event) return undefined
    const { currency0, currency1, fee, tickSpacing, hooks } = event.args
    return { currency0, currency1, fee, tickSpacing, hooks }
  }
}

export async function listPairsOnDexScreener(token: Address): Promise<ListedPair[]> {
  try {
    const url = `https://api.dexscreener.com/token-pairs/v1/ink/${token}`
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000) })
    if (!response.ok) throw new Error(`Status ${response.status}`)
    return (await response.json()) as ListedPair[]
  } catch {
    throw new AppError(502, 'POOL_SEARCH_UNAVAILABLE', 'The pool search did not respond')
  }
}
