import { isAddressEqual, parseEther, type Address } from 'viem'
import type { MissionReport } from './mission-reports.ts'
import type { Mission } from './belongings.ts'
import type { Token } from './tokens.ts'

/** Stays behind as ETH, to pay for transactions. */
export const GAS_RESERVE = parseEther('0.00005')

/** What waiting missions may still take out of the wallet. Their money stays there until they trade. */
export function committed(token: Token, account: Address, missions: Mission[], reports: Record<string, MissionReport>): bigint {
  return missions
    .filter((mission) => isAddressEqual(mission.account, account))
    .map((mission) => stillNeeds(mission, token, reports[mission.id]))
    .reduce((sum, amount) => sum + amount, 0n)
}

/** What one mission may still take of a token. */
export function stillNeeds({ swaps: [entry, exit] }: Mission, token: Token, report: MissionReport | undefined): bigint {
  if (report && report.status !== 'active') return 0n
  if (entry && isAddressEqual(entry.gives.token, token.address)) return entry.gives.amount - (report?.spent ?? 0n)
  if (exit && isAddressEqual(exit.gives.token, token.address)) return atMost(report?.received ?? 0n, exit.gives.amount) - (report?.sale?.sold ?? 0n)
  return 0n
}

/** How much ETH to wrap, so that a new order doesn't live off the WETH that waiting missions count on. */
export function toWrap(amount: bigint, wallet: { wrapped: bigint; ether: bigint; committed: bigint }): bigint {
  const missing = atLeast(amount - wallet.wrapped, 0n)
  const missingForAll = atLeast(amount + wallet.committed - wallet.wrapped, 0n)
  return atLeast(missing, atMost(missingForAll, wallet.ether))
}

const atLeast = (amount: bigint, floor: bigint) => (amount > floor ? amount : floor)
const atMost = (amount: bigint, cap: bigint) => (amount < cap ? amount : cap)
