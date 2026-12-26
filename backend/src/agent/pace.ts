/** A part is traded this long before its share ends, so there is time for a second try. */
const LAST_CALL_SECONDS = 600

/** Every part of a mission gets an equal share of the time. Unix seconds. */
export interface Pace {
  start: number
  end: number
  parts: number
}

/** Which part is due now, counted from 1, and until when. */
export function currentShare({ start, end, parts }: Pace, now: number): { part: number; endsAt: number } {
  const length = (end - start) / parts
  const part = Math.min(parts, Math.floor((now - start) / length) + 1)
  return { part, endsAt: start + part * length }
}

/** When the share that contains `now` stops waiting for a better moment. */
export function lastCall(pace: Pace, now: number): number {
  return currentShare(pace, now).endsAt - LAST_CALL_SECONDS
}

/** Models like to wait for a better price until the time is gone. This is why they don't get to. */
export function isOverdue(pace: Pace, partsUsed: number, now: number): boolean {
  const { part } = currentShare(pace, now)
  return partsUsed < (now >= lastCall(pace, now) ? part : part - 1)
}

/** A part may trade during the share before its own. In a rally that goes on, that keeps the later parts for later. */
export function earliestTrade({ start, end, parts }: Pace, partsUsed: number): number {
  return start + Math.max(0, partsUsed - 1) * ((end - start) / parts)
}
