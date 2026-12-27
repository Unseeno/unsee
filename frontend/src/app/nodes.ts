import { fallback, http, type Transport } from 'viem'

/** The strictest of the public nodes turns down more questions than this at once. */
const MOST_AT_ONCE = 10
const TIMEOUT_MS = 10_000

/** Asks the first node, and the next one whenever it doesn't answer. */
export function throughNodes(urls: readonly string[]): Transport {
  return fallback(urls.map((url) => http(url, { batch: { batchSize: MOST_AT_ONCE }, timeout: TIMEOUT_MS, retryCount: 1 })))
}
