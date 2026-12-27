import type { Address, Hex } from 'viem'
import { WETH } from './addresses.ts'
import { poolIdOf, type PoolKey } from './pools.ts'
import { hashGate, type PriceGate } from './price-gate.ts'
import type { Swap } from './seaport.ts'

/** An order in this many units can trade almost any part of itself. Rounding costs at most one ten-thousandth. */
export const FINE_UNITS = 10_000

/** What a user allows the agent to trade, for ETH held as WETH. */
export interface AgentOrder {
  account: Address
  /** An ETH pool. It names the token and gives the price that triggers watch. */
  poolKey: PoolKey
  /** True buys the token with WETH, false sells it. */
  zeroForOne: boolean
  amountIn: bigint
  /** The least the account receives for all of `amountIn`, after every fee. */
  minAmountOut: bigint
  /** The order trades in steps of one unit. Both amounts are multiples of this number. */
  units: number
  /** Unix seconds. */
  deadline: bigint
  counter: bigint
  salt: Hex
  /** Has a contract enforce the price that the order waits for. */
  gate?: PriceGate | undefined
}

export interface SignedOrder {
  order: AgentOrder
  signature: Hex
}

/** Only the operator can settle it, also behind a gate, so a signature that shows up on the chain is of no use to anyone else. */
export function toSwap({ account, amountIn, minAmountOut, deadline, counter, salt, gate, ...order }: AgentOrder, operator: Address): Swap {
  const [spends, receives] = tokensOf(order)
  return {
    offerer: account,
    settler: gate?.address ?? operator,
    ...(gate && { terms: hashGate(gate, poolIdOf(order.poolKey)) }),
    gives: { token: spends, amount: amountIn },
    wants: [{ token: receives, amount: minAmountOut, recipient: account }],
    isDivisible: true,
    deadline,
    counter,
    salt,
  }
}

/** What the order spends and what it receives. */
export function tokensOf({ zeroForOne, poolKey }: Pick<AgentOrder, 'zeroForOne' | 'poolKey'>): [Address, Address] {
  return zeroForOne ? [WETH, poolKey.currency1] : [poolKey.currency1, WETH]
}

/** The part of the signed amounts that belongs to this many units. */
export function portionOf({ amountIn, minAmountOut, units }: AgentOrder, traded: number): { amountIn: bigint; minAmountOut: bigint } {
  const share = (amount: bigint) => (amount / BigInt(units)) * BigInt(traded)
  return { amountIn: share(amountIn), minAmountOut: share(minAmountOut) }
}
