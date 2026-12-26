interface Limits {
  marketPrice: number
  highestBuy: number
  lowestSell: number
}

/** The rule of the blind table: both sides trade at the market price, or nothing happens. */
export function negotiate({ marketPrice, highestBuy, lowestSell }: Limits): boolean {
  return lowestSell <= marketPrice && marketPrice <= highestBuy
}
