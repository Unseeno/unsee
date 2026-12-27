import { signal } from '@preact/signals'
import type { Check, Mission } from './belongings.ts'

export type MissionStatus = 'active' | 'done' | 'stopped' | 'expired' | 'invalid' | 'gone'

export interface MissionReport {
  status: MissionStatus
  runs: number
  /** Totals of the trades that ran, as anyone can read them on the chain. */
  spent?: bigint
  received?: bigint
  /** What a round trip sold of the tokens it had bought. A big sale can take several trades. */
  sale?: { sold: bigint; returned: bigint }
  /** Missing while nothing has traded, and when the chain could not be read that far back. */
  check?: Check | undefined
}

/** A sale leaves up to this share of the tokens, because orders trade in steps. */
const UNSOLD_PERCENT = 1n

export const isSold = ({ sale, received = 0n }: MissionReport): boolean => sale !== undefined && sale.sold * 100n >= received * (100n - UNSOLD_PERCENT)

/** Blocks and clocks don't agree to the second. */
const LATE_SECONDS = 60

/**
 * Whether nothing can trade any more. The server's word isn't enough for that: what was signed can trade until it is
 * used up, cancelled on the chain, or out of time.
 */
export function isFinal({ runs, exitHash, expiresAt, isCancelled }: Pick<Mission, 'runs' | 'exitHash' | 'expiresAt' | 'isCancelled'>, report: MissionReport, now: number): boolean {
  if (report.status === 'active') return false
  const isUsedUp = report.runs >= runs && (!exitHash || isSold(report))
  return isUsedUp || isCancelled === true || now > expiresAt + LATE_SECONDS
}

/** How the missions are doing, by the server's name for them. */
export const reports = signal<Record<string, MissionReport>>({})
