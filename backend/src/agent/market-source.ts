import type { Address, Hex } from 'viem'
import type { PoolView } from '../market/market.ts'
import { moodOf, type Mood } from '../market/mood.ts'
import type { MarketNews } from './thinker.ts'

const TIMEOUT_MS = 10_000

/** Reads prices and mood from our own market server, which nobody can link to a mission. */
export function readMarket(baseUrl: string) {
  const read = async <Body>(path: string): Promise<Body> => {
    const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`The market server answered ${response.status}`)
    return (await response.json()) as Body
  }
  return async (poolId: Hex, token: Address): Promise<MarketNews> => {
    const [{ bars, trades }, mood] = await Promise.all([
      read<PoolView>(`/pools/${poolId}?frame=5m`),
      // An agent can do without the mood, but not without prices.
      read<(Mood & { at: number }) | null>('/mood').catch(() => null),
    ])
    return { bars, trades, mood: moodOf(mood ?? undefined, token, Math.floor(Date.now() / 1_000)) }
  }
}
