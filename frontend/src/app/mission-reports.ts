import { signal } from '@preact/signals'
import type { Check, Mission } from './belongings.ts'

export type MissionStatus = 'active' | 'done' | 'stopped' | 'expired' | 'invalid' | 'gone'

export interface MissionReport {
  status: MissionStatus
  runs: number
  /** When we began to ask, in seconds. */
  readAt: number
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

type News = Pick<MissionReport, 'status' | 'runs' | 'readAt'>

/**
 * Whether nothing can trade any more. The server's word isn't enough for that: what was signed can trade until it is
 * used up, cancelled on the chain, or out of time. The sale of a round trip is never used up, because it covers more
 * than the buy should bring.
 */
export function isFinal({ runs, exitHash, expiresAt, cancelledAt }: Pick<Mission, 'runs' | 'exitHash' | 'expiresAt' | 'cancelledAt'>, { status, runs: ran, readAt }: News): boolean {
  if (status === 'active') return false
  const isUsedUp = !exitHash && ran >= runs
  return isUsedUp || readAt > Math.min(expiresAt, cancelledAt ?? Infinity) + LATE_SECONDS
}

/** Whether news about a mission that is over can wait. The server knows of a last trade a moment before our node shows it. */
export function isFresh({ runs, exitHash }: Pick<Mission, 'runs' | 'exitHash'>, report: MissionReport, now: number): boolean {
  if (report.status === 'active' || now - report.readAt > LATE_SECONDS) return false
  return report.status !== 'done' || (report.runs >= runs && (!exitHash || isSold(report)))
}

/** How the missions are doing, by the server's name for them. */
export const reports = signal<Record<string, MissionReport>>({})
