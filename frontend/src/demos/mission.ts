export interface Mission {
  dropPercent: number
  spendEth: number
}

export interface Fill {
  /** Position in the price series. */
  index: number
  received: number
  minimum: number
}

export const DROPS = [5, 10, 15, 20, 25] as const

/** The rule is signed at this position of the sample market. Everything before it is history. */
export const SIGNED_AT = 110

const SAMPLES = 320
const ETH_PER_TOKEN = 0.00001954
const SLIPPAGE = 0.02

/** Buys at the first price after signing that is low enough. Prices are relative to each other, not absolute. */
export function runMission({ dropPercent, spendEth }: Mission, prices: readonly number[], signedAt: number): Fill | undefined {
  const signedPrice = prices[signedAt]!
  const trigger = signedPrice * (1 - dropPercent / 100)
  const index = prices.findIndex((price, position) => position >= signedAt && price <= trigger)
  if (index < 0) return undefined

  const tokensAt = (price: number) => Math.floor((spendEth * signedPrice) / (ETH_PER_TOKEN * price))
  return { index, received: tokensAt(prices[index]!), minimum: minimumFor({ dropPercent, spendEth }) }
}

/** The fewest tokens that the visitor signs for: the amount at the trigger price, less slippage. */
export function minimumFor({ dropPercent, spendEth }: Mission): number {
  return Math.floor((spendEth / (ETH_PER_TOKEN * (1 - dropPercent / 100))) * (1 - SLIPPAGE))
}

/** A made-up market: a restless price that drifts down by about 28% after the rule is signed. */
export function samplePrices(): number[] {
  const random = seededRandom(57_073)
  let noise = 0
  return Array.from({ length: SAMPLES }, (_, position) => {
    noise = noise * 0.93 + (random() - 0.5) * 0.024
    const progress = Math.max(0, position - SIGNED_AT) / (SAMPLES - SIGNED_AT)
    return 1 + noise - 0.28 * progress ** 1.15
  })
}

function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48_271) % 2_147_483_647
    return state / 2_147_483_647
  }
}
