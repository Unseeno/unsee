import type { ListedCoin } from '../../../../backend/src/market/market.ts'

/** HKT. A busier coin may just be crashing, which makes a poor first sight. */
const FIRST_COIN = '0xcf010ba185fd6ee6027b141e2c32614d673f8258'

const CRASH_PERCENT = -95
const SMALLEST_MARKET_CAP_USD = 1_000
const TEST_NAME = /\btest(ing|er)?\d*\b/i

export type Order = 'traded' | 'rising' | 'falling' | 'new'

/** Traps, crashed coins and test tokens only show up in a search, so that whoever holds one still finds it. */
export function arrange(list: ListedCoin[], order: Order, search: string): ListedCoin[] {
  const wanted = search.trim().toLowerCase()
  const matches = list.filter((coin) =>
    wanted ? [coin.name, coin.symbol, coin.address].some((text) => text.toLowerCase().includes(wanted)) : isWorthShowing(coin),
  )
  const rank: Record<Order, (coin: ListedCoin) => number> = {
    traded: ({ volumeUsd }) => volumeUsd,
    rising: ({ change24h }) => change24h,
    falling: ({ change24h }) => -change24h,
    new: ({ createdAt }) => createdAt,
  }
  return matches.sort((a, b) => rank[order](b) - rank[order](a))
}

function isWorthShowing({ name, symbol, change24h, marketCapUsd, isTrap }: ListedCoin): boolean {
  // Zero means that nobody told us the market cap.
  const isDead = change24h <= CRASH_PERCENT || (marketCapUsd > 0 && marketCapUsd < SMALLEST_MARKET_CAP_USD)
  return !isTrap && !isDead && !TEST_NAME.test(name) && !TEST_NAME.test(symbol)
}

/** The coin that opens when nobody asked for a certain one. */
export function firstCoin(list: ListedCoin[]): ListedCoin | undefined {
  return list.find(({ address }) => address.toLowerCase() === FIRST_COIN) ?? arrange(list, 'traded', '')[0]
}

/** Anyone can copy a coin's name. The one with more money behind it is usually the original. */
export function namesakeOf(coin: ListedCoin, list: ListedCoin[]): ListedCoin | undefined {
  const symbol = coin.symbol.toLowerCase()
  return list.find(
    (other) => other.address !== coin.address && other.symbol.toLowerCase() === symbol && other.liquidityUsd > coin.liquidityUsd,
  )
}
