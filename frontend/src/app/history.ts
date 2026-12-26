export interface BlockRange {
  fromBlock: bigint
  toBlock: bigint
}

/** The ranges of at most `width` blocks after `first` in which a value changed. The value must never go back to an earlier one. */
export async function rangesOfChange(valueAt: (block: bigint) => Promise<unknown>, first: bigint, last: bigint, width: bigint): Promise<BlockRange[]> {
  const search = async (start: bigint, before: unknown, end: bigint, after: unknown): Promise<BlockRange[]> => {
    if (before === after) return []
    if (end - start <= width) return [{ fromBlock: start + 1n, toBlock: end }]
    const middle = (start + end) / 2n
    const between = await valueAt(middle)
    return [...(await search(start, before, middle, between)), ...(await search(middle, between, end, after))]
  }
  return search(first, await valueAt(first), last, await valueAt(last))
}
