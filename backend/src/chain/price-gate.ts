import { encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, type Address, type Hex } from 'viem'
import type { PastPrice } from './past-price.ts'

/**
 * A contract that lets an order trade only after the pool has reached a price. The order names it as its zone and signs
 * a hash of these terms, which the first trade shows to everyone.
 */
export interface PriceGate {
  address: Address
  /** Uniswap's square root price counts tokens per ETH, so a low one means an expensive token. */
  sqrtPriceAtMost: bigint
  sqrtPriceAtLeast: bigint
  /** Prices up to this block don't count. */
  afterBlock: bigint
  /** An order that has to trade first. Zero if there is none. */
  afterOrder: Hex
  secret: Hex
}

export const priceGateAbi = parseAbi([
  'function OPERATOR() view returns (address)',
  'error NotTheOperator()',
  'error NotTheSignedCondition()',
  'error OtherOrderComesFirst()',
  'error PriceTooOld()',
  'error WrongHeader()',
  'error PriceNotReached(uint160 sqrtPrice)',
])

type Limits = Pick<PriceGate, 'sqrtPriceAtMost' | 'sqrtPriceAtLeast'>
type PriceCondition = { kind: 'price_below'; price: bigint } | { kind: 'price_above'; price: bigint } | { kind: 'price_outside'; floor: bigint; target: bigint }

/** Uniswap's prices never get this far. */
const NEVER_BELOW = 0n
const NEVER_ABOVE = 2n ** 160n - 1n

/** The square root prices at which `priceInEth` meets the condition, to the last digit. */
export function gateLimits(condition: PriceCondition, tokenDecimals: number): Limits {
  const scale = 10n ** BigInt(tokenDecimals) * 2n ** 192n
  const atLeastWorth = (price: bigint) => capped(squareRoot(scale / price))
  const atMostWorth = (price: bigint) => capped(squareRoot(scale / (price + 1n)) + 1n)
  if (condition.kind === 'price_above') return { sqrtPriceAtMost: atLeastWorth(condition.price), sqrtPriceAtLeast: NEVER_ABOVE }
  if (condition.kind === 'price_below') return { sqrtPriceAtMost: NEVER_BELOW, sqrtPriceAtLeast: atMostWorth(condition.price) }
  return { sqrtPriceAtMost: atLeastWorth(condition.target), sqrtPriceAtLeast: atMostWorth(condition.floor) }
}

const TERMS = parseAbiParameters([
  'Condition condition',
  'struct Condition { bytes32 poolId; uint160 sqrtPriceAtMost; uint160 sqrtPriceAtLeast; uint64 afterBlock; bytes32 afterOrder; bytes32 secret; }',
])
const EVIDENCE = parseAbiParameters([
  'Condition condition, PastPrice past',
  'struct Condition { bytes32 poolId; uint160 sqrtPriceAtMost; uint160 sqrtPriceAtLeast; uint64 afterBlock; bytes32 afterOrder; bytes32 secret; }',
  'struct PastPrice { uint256 blockNumber; bytes header; bytes[] accountProof; bytes[] storageProof; }',
])

/** What the order signs in place of the terms. */
export const hashGate = (gate: PriceGate, poolId: Hex): Hex => keccak256(encodeAbiParameters(TERMS, [{ ...gate, poolId }]))

/** What the gate wants to see before a trade. */
export const encodeEvidence = (gate: PriceGate, poolId: Hex, past: PastPrice): Hex => encodeAbiParameters(EVIDENCE, [{ ...gate, poolId }, past])

const capped = (sqrtPrice: bigint): bigint => (sqrtPrice < NEVER_ABOVE ? sqrtPrice : NEVER_ABOVE)

/** Rounded down. */
function squareRoot(value: bigint): bigint {
  if (value < 2n) return value
  let root = 2n ** BigInt(Math.ceil(value.toString(2).length / 2))
  while (true) {
    const next = (root + value / root) / 2n
    if (next >= root) return root
    root = next
  }
}
