import type { CreditToken } from '../../../backend/src/credits/types.ts'
import { ApiError } from './api.ts'

/** The server takes this many credits per request. */
const MAX_BATCH = 64

export function totalOf(credits: CreditToken[]): number {
  return credits.reduce((total, { denomination }) => total + denomination, 0)
}

/** Credits can't be split. Returns undefined when the pieces don't add up to exactly `amount`. */
export function pickCredits(credits: CreditToken[], amount: number): CreditToken[] | undefined {
  const picked: CreditToken[] = []
  let rest = amount
  // Each denomination divides the next one, so taking the largest first always finds a fit if there is one.
  for (const credit of credits.toSorted((a, b) => b.denomination - a.denomination)) {
    if (credit.denomination > rest) continue
    picked.push(credit)
    rest -= credit.denomination
  }
  return rest === 0 ? picked : undefined
}

/** Calls `onSpent` for credits the server took, now or earlier. They are worth nothing from then on. */
export async function handOver(
  credits: CreditToken[],
  redeem: (batch: CreditToken[]) => Promise<void>,
  onSpent: (batch: CreditToken[]) => void,
): Promise<void> {
  for (let start = 0; start < credits.length; start += MAX_BATCH) {
    const batch = credits.slice(start, start + MAX_BATCH)
    try {
      await redeem(batch)
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'CREDIT_ALREADY_SPENT') throw error
      // The server refuses the whole batch for one spent credit. Going one by one finds it.
      if (batch.length > 1) {
        for (const credit of batch) await handOver([credit], redeem, onSpent)
        continue
      }
    }
    onSpent(batch)
  }
}
