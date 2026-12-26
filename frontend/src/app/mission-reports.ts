import { signal } from '@preact/signals'

export type MissionStatus = 'active' | 'done' | 'stopped' | 'expired' | 'invalid' | 'gone'

export interface MissionReport {
  status: MissionStatus
  runs: number
  /** Totals of the trades that ran, as anyone can read them on the chain. */
  spent?: bigint
  received?: bigint
  /** What a round trip sold of the tokens it had bought. A big sale can take several trades. */
  sale?: { sold: bigint; returned: bigint }
}

/** How the missions are doing, by the server's name for them. */
export const reports = signal<Record<string, MissionReport>>({})
