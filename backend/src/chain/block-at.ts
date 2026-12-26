import type { InkClient } from './client.ts'

/** Finds the first block whose timestamp is at or after `timestamp`, which must not be in the future. */
export async function firstBlockAt(client: InkClient, timestamp: bigint): Promise<bigint> {
  let low = 0n
  let high = await client.getBlockNumber({ cacheTime: 0 })
  while (low < high) {
    const middle = (low + high) / 2n
    const block = await client.getBlock({ blockNumber: middle })
    if (block.timestamp < timestamp) low = middle + 1n
    else high = middle
  }
  return low
}
