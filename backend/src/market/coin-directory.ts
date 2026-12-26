import { setTimeout as pause } from 'node:timers/promises'
import { isAddressEqual, zeroAddress, type Address, type Hex } from 'viem'
import { z } from 'zod'

const POOLS_URL = 'https://api.geckoterminal.com/api/v2/networks/ink'
const TIMEOUT_MS = 10_000
const ETH_ID = `ink_${zeroAddress}`
const UNISWAP_V4 = 'uniswap-v4-ink'
/** Below this, a small order moves the price too far to be worth showing. */
const LEAST_LIQUIDITY_USD = 1_000
const ROUNDS_KEPT = 6
const NAME_LENGTH = 40
const SYMBOL_LENGTH = 16

export interface Coin {
  address: Address
  poolId: Hex
  name: string
  symbol: string
  decimals: number
  priceEth: number
  ethUsd: number
  /** In percent. */
  change1h: number
  change24h: number
  volumeUsd: number
  trades: number
  liquidityUsd: number
  marketCapUsd: number
  /** Unix time in seconds. */
  createdAt: number
  logoUrl: string | undefined
}

const amount = z.coerce.number()
const reference = z.object({ data: z.object({ id: z.string() }) })

const listPage = z.object({
  data: z.array(
    z.object({
      attributes: z.object({
        address: z.string(),
        base_token_price_usd: amount,
        base_token_price_native_currency: amount,
        fdv_usd: amount,
        market_cap_usd: amount.nullable(),
        reserve_in_usd: amount,
        pool_created_at: z.string().nullable(),
        price_change_percentage: z.object({ h1: amount, h24: amount }),
        volume_usd: z.object({ h24: amount }),
        transactions: z.object({ h24: z.object({ buys: z.number(), sells: z.number() }) }),
      }),
      relationships: z.object({ base_token: reference, quote_token: reference, dex: reference }),
    }),
  ),
  included: z.array(
    z.object({
      id: z.string(),
      attributes: z.object({
        address: z.string(),
        name: z.string(),
        symbol: z.string(),
        decimals: z.number().int().min(0).max(36).nullish(),
        image_url: z.string().nullish(),
      }),
    }),
  ),
})
export type ListPage = z.input<typeof listPage>

interface Project {
  address: Address
  name: string
  symbol: string
}

interface CoinDirectoryOptions {
  /** Pages to combine. The first ones win when the source allows no more requests. */
  pages: readonly (string | number)[]
  readPage: (page: string | number) => Promise<unknown>
  /** Wait between two pages, because the free source allows few requests per minute. */
  pauseMs: number
  /** Other coins with the name or the ticker of this one are not listed. */
  project?: Project
}

/** The coins worth showing: everything that trades against ETH on Uniswap v4 with some money behind it. */
export class CoinDirectory {
  readonly #options: CoinDirectoryOptions
  readonly #known = new Map<Address, { coin: Coin; roundsMissing: number }>()

  constructor(options: CoinDirectoryOptions) {
    this.#options = options
  }

  get coins(): Coin[] {
    return [...this.#known.values()].map(({ coin }) => coin)
  }

  /** Coins appear page by page, so the first ones don't wait for the last. */
  async refresh(): Promise<void> {
    const found = new Map<Address, Coin>()
    let failure: unknown
    for (const [position, page] of this.#options.pages.entries()) {
      if (position > 0) await pause(this.#options.pauseMs)
      try {
        for (const coin of coinsOn(listPage.parse(await this.#options.readPage(page)))) {
          if (this.#isImpostor(coin)) continue
          const known = found.get(coin.address)
          if (known && known.liquidityUsd >= coin.liquidityUsd) continue
          found.set(coin.address, coin)
          // A shallower pool on an early page must not replace the one that a later page is about to list again.
          const listed = this.#known.get(coin.address)?.coin
          if (!listed || listed.poolId === coin.poolId) this.#remember(coin)
        }
      } catch (error) {
        failure = error
      }
    }
    if (found.size === 0) throw failure ?? new Error('No coins found')
    if (!failure) for (const coin of found.values()) this.#remember(coin)

    // Coins near the end of the list come and go. Dropping them at once would throw their price history away.
    for (const [address, entry] of this.#known) {
      if (!found.has(address) && ++entry.roundsMissing > ROUNDS_KEPT) this.#known.delete(address)
    }
  }

  #isImpostor(coin: Coin): boolean {
    const { project } = this.#options
    if (project && isAddressEqual(coin.address, project.address)) return false
    const names = [coin.name, coin.symbol]
    if (names.some(isDisguised)) return true
    if (!project) return false
    const [name, symbol] = [project.name.toLowerCase(), project.symbol.toLowerCase()]
    const [hasName, isSymbol] = [new RegExp(spelled(name)), new RegExp(`^\\$*${spelled(symbol)}\\$*$`)]
    return names.map(plainWords).some((words) => {
      const joined = words.join('')
      return hasName.test(joined) || isSymbol.test(joined) || words.some((word) => isSymbol.test(word))
    })
  }

  #remember(coin: Coin): void {
    if (coin.liquidityUsd < LEAST_LIQUIDITY_USD) this.#known.delete(coin.address)
    else this.#known.set(coin.address, { coin, roundsMissing: 0 })
  }
}

/** Rankings leave a quiet coin out, so the project's own is asked for by its address, and first. */
export const geckoPages = (project: Address): string[] => [
  `tokens/${project}/pools?page=1`,
  'trending_pools?page=1',
  'pools?page=1',
  'pools?page=2',
  'pools?page=3',
  'new_pools?page=1',
]

export async function readGeckoPage(page: string | number): Promise<unknown> {
  const response = await fetch(`${POOLS_URL}/${page}&include=base_token,quote_token`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`GeckoTerminal answered ${response.status}`)
  return response.json()
}

function coinsOn({ data, included }: z.output<typeof listPage>): Coin[] {
  const tokens = new Map(included.map(({ id, attributes }) => [id, attributes]))
  return data.flatMap(({ attributes: pool, relationships }) => {
    const token = tokens.get(relationships.base_token.data.id)
    const isEthPool =
      relationships.dex.data.id === UNISWAP_V4 &&
      relationships.quote_token.data.id === ETH_ID &&
      pool.base_token_price_native_currency > 0
    if (!isEthPool || !token || token.decimals == null) return []
    return {
      address: token.address as Address,
      poolId: pool.address as Hex,
      name: readable(token.name, NAME_LENGTH),
      symbol: readable(token.symbol, SYMBOL_LENGTH),
      decimals: token.decimals,
      priceEth: pool.base_token_price_native_currency,
      ethUsd: pool.base_token_price_usd / pool.base_token_price_native_currency,
      change1h: pool.price_change_percentage.h1,
      change24h: pool.price_change_percentage.h24,
      volumeUsd: pool.volume_usd.h24,
      trades: pool.transactions.h24.buys + pool.transactions.h24.sells,
      liquidityUsd: pool.reserve_in_usd,
      marketCapUsd: pool.market_cap_usd || pool.fdv_usd,
      createdAt: Date.parse(pool.pool_created_at ?? '') / 1_000 || 0,
      logoUrl: token.image_url ?? undefined,
    }
  })
}

/** Some alphabets have letters that look just like Latin ones. Honest names don't mix those, and Cherokee and Lisu hardly serve any other purpose here. */
function isDisguised(text: string): boolean {
  const mixes = /\p{Script=Latin}/u.test(text) && /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}]/u.test(text)
  return mixes || /[\p{Script=Cherokee}\p{Script=Lisu}]/u.test(text)
}

/** What people put in place of the letters in our name. */
const LOOKALIKES: Record<string, string> = { 0: 'o', 3: 'e', 5: 's', ᴜ: 'u', ɴ: 'n', ꜱ: 's', ᴇ: 'e', ᴏ: 'o' }

/** A name as a hasty reader takes it in: without accents, capitals or lookalikes. */
function plainWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/./gu, (letter) => LOOKALIKES[letter] ?? letter)
    .split(/[^\p{L}\p{N}$]+/u)
}

/** A pattern for a word in which a dollar sign may stand for an S or decorate any other place. */
function spelled(word: string): string {
  return [...word].map((letter) => (letter === 's' ? '[s$]' : letter)).join('\\$*')
}

/** Anyone can name a token anything, including characters that turn text around or hide it. */
function readable(text: string, length: number): string {
  return [...text.replaceAll(/\p{C}/gu, '')].slice(0, length).join('')
}
