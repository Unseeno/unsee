import { isAddress, type Address, type Hex } from 'viem'

export const ROOMS = ['trade', 'chat', 'wallet', 'deals', 'credits'] as const
export type Room = (typeof ROOMS)[number]

export interface DealReference {
  id: string
  secret: Hex
}

export interface Route {
  room: Room
  /** The coin to trade. */
  coin?: Address
  deal?: DealReference
}

/** Everything after `#` stays in the browser, so rooms and deals never show up in a server log. */
export function parseRoute(hash: string): Route {
  const [name, id, key] = hash.replace(/^#/, '').split('/')
  const room = ROOMS.find((known) => known === name) ?? 'trade'
  if (room === 'trade' && id && isAddress(id, { strict: false })) return { room, coin: id }
  if (room !== 'deals' || !id || !/^[0-9a-f]{64}$/.test(key ?? '')) return { room }
  return { room, deal: { id, secret: `0x${key}` } }
}

export function dealLink(origin: string, { id, secret }: DealReference): string {
  return `${origin}/app/#deals/${id}/${secret.slice(2)}`
}
