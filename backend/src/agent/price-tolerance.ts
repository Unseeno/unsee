/** How far a price may move between checking a trade and its execution. */
const TOLERANCE_PERCENT = 1n

export const lowestWithTolerance = (value: bigint): bigint => (value * (100n - TOLERANCE_PERCENT)) / 100n
