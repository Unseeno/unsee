import { parseEther } from 'viem'
import { GAS_RESERVE } from './commitments.ts'
import { totalOf, type MissionDraft } from './order.ts'

/** Amounts someone has to type at an exchange stay this round. */
const GRAIN = parseEther('0.000001')
/** How far a share may be from an equal one, in both directions. */
const VARIATION = 0.4
const PRECISION = 1_000_000
/** Parts of one order leave up to this far apart. */
export const SPREAD_MINUTES = 15
const MINUTES_PER_DAY = 1_440

export interface Held {
  wrapped: bigint
  ether: bigint
}

/** Splits an amount unevenly, because equal amounts would show that they belong together. */
export function splitAmount(total: bigint, count: number, random = Math.random): bigint[] {
  const weights = Array.from({ length: count }, () => 1 - VARIATION + random() * 2 * VARIATION)
  const sum = weights.reduce((all, weight) => all + weight, 0)
  const others = weights.slice(1).map((weight) => {
    const share = (total * BigInt(Math.floor((weight / sum) * PRECISION))) / BigInt(PRECISION)
    return share - (share % GRAIN)
  })
  return [others.reduce((rest, share) => rest - share, total), ...others]
}

/** The smallest share a split can come to. */
export function leastShare(total: bigint, count: number): bigint {
  if (count === 1) return total
  const share = (1 - VARIATION) / (1 - VARIATION + (count - 1) * (1 + VARIATION))
  return (total * BigInt(Math.floor(share * PRECISION))) / BigInt(PRECISION) - GRAIN
}

/** Seconds between the moment a part has its money and its first transaction. Wallets that act one after another would show that they belong together. */
export function pauseBefore(count: number, random = Math.random): number {
  return count > 1 ? Math.floor(random() * SPREAD_MINUTES * 60) : 0
}

/** Parts that wait for the same price would all trade when it comes, so each one stays at the blind table for a while of its own. */
export function spreadOut(draft: MissionDraft, random = Math.random): MissionDraft {
  const { kind } = draft.trigger
  if (kind !== 'falls' && kind !== 'rises') return draft
  const wait = 1 + Math.floor(random() * SPREAD_MINUTES)
  const longest = MINUTES_PER_DAY - SPREAD_MINUTES
  return { ...draft, tableMinutes: Math.min(draft.tableMinutes, longest) + wait }
}

/** How much ETH a wallet still has to get before it can spend `total`. */
export function stillToSend(total: bigint, { wrapped, ether }: Held): bigint {
  if (wrapped >= total) return 0n
  const needed = total - wrapped + GAS_RESERVE
  return needed > ether ? needed - ether : 0n
}

/** What each run can spend when a wallet starts with the money it has. */
export function amountFrom(draft: MissionDraft, { wrapped, ether }: Held): bigint {
  const usable = wrapped + (ether > GAS_RESERVE ? ether - GAS_RESERVE : 0n)
  return (usable * draft.amount) / totalOf(draft)
}
