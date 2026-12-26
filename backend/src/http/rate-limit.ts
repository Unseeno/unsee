import { createHash, randomBytes } from 'node:crypto'
import { isIPv6 } from 'node:net'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context, MiddlewareHandler } from 'hono'
import { AppError } from '../errors.ts'

const WINDOW_MS = 60_000
const MAX_CLIENTS = 100_000

/** Identifies the caller, for rate limiting only. */
export type ClientOf = (context: Context) => string

/** `proxyHeader` is set by a reverse proxy you control. Without one, callers could write anything into it. */
export function clientBehind(proxyHeader: string | undefined): ClientOf {
  return (context) => (proxyHeader && context.req.header(proxyHeader)) || (getConnInfo(context).remote.address ?? 'unknown')
}

/** Middleware that counts each request as `cost` requests of its caller. */
export function limitRequests(requestsPerMinute: number, clientOf: ClientOf): (cost: number) => MiddlewareHandler {
  const limiter = new RateLimiter(requestsPerMinute)
  return (cost) => async (context, next) => {
    if (!limiter.allows(clientOf(context), cost)) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Too many requests. Wait a minute and try again.')
    await next()
  }
}

/** Counts requests per client in memory. Clients are hashed with a key that changes every window and is never stored. */
export class RateLimiter {
  readonly #limit: number
  readonly #counts = new Map<string, number>()
  #windowKey = randomBytes(16)
  #windowEndsAt = 0

  constructor(requestsPerMinute: number) {
    this.#limit = requestsPerMinute
  }

  /** A request that is expensive to serve counts as `cost` requests. */
  allows(client: string, cost = 1): boolean {
    if (Date.now() >= this.#windowEndsAt || this.#counts.size > MAX_CLIENTS) this.#startWindow()
    const id = createHash('sha256').update(this.#windowKey).update(networkOf(client)).digest('base64')
    const count = (this.#counts.get(id) ?? 0) + cost
    this.#counts.set(id, count)
    return count <= this.#limit
  }

  #startWindow(): void {
    this.#counts.clear()
    this.#windowKey = randomBytes(16)
    this.#windowEndsAt = Date.now() + WINDOW_MS
  }
}

/** One subscriber usually controls a whole IPv6 /64, so addresses inside it count as one client. */
function networkOf(client: string): string {
  if (!isIPv6(client)) return client
  const [address] = client.split('%')
  // The URL parser brings every notation into the same short form.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1)
  const [left = [], right = []] = canonical.split('::').map((half) => half.split(':').filter(Boolean))
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
  return isMappedIPv4(groups) ? toIPv4(groups.slice(6)) : groups.slice(0, 4).join(':')
}

function isMappedIPv4(groups: string[]): boolean {
  return groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff'
}

function toIPv4(groups: string[]): string {
  return groups.flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join('.')
}
