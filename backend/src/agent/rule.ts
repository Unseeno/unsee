import { size, type Hex } from 'viem'
import { z } from 'zod'
import type { AgentOrder, SignedOrder } from '../chain/agent-order.ts'
import { isEthPool } from '../chain/pools.ts'
import { AppError } from '../errors.ts'
import { address, bytes, poolKey } from '../fields.ts'
import { isPledged, type Condition } from './pledge.ts'

/** An AI decides when to trade each part. */
export interface Judgment {
  kind: 'judgment'
  /** What the user wants, in their own words. */
  brief: string
  /** The agent seals its diary to this key. */
  diaryKey: Hex
}

/** Prices are wei per whole token. `price_outside` holds at or below the floor, and at or above the target. */
export type PriceTrigger = { kind: 'price_below' | 'price_above'; price: bigint } | { kind: 'price_outside'; floor: bigint; target: bigint }

export const isPriceTrigger = (trigger: Condition): trigger is PriceTrigger => trigger.kind.startsWith('price_')

/** The engine trades by this test, and the browser checks finished trades with it. */
export function isPriceReached(trigger: PriceTrigger, price: bigint): boolean {
  if (trigger.kind === 'price_outside') return price <= trigger.floor || price >= trigger.target
  return trigger.kind === 'price_below' ? price <= trigger.price : price >= trigger.price
}

/** `schedule` runs whenever the mission's interval allows it. */
export type Trigger = PriceTrigger | { kind: 'schedule' } | Judgment

/** Seconds between two runs. Keeps a mistaken agent from trading everything at once. */
export const MIN_JUDGMENT_INTERVAL = 300
export const MAX_BRIEF_LENGTH = 500
const MAX_RUNS = 1_000
const MAX_UNITS = 1_000_000

/** A sell of whatever the buy brought in. It is signed for more than that, and the agent trades the units it needs. */
interface Exit extends SignedOrder {
  trigger: PriceTrigger
  secret: Hex
}

/** One signed order and the condition for running it. */
export interface AgentRule extends SignedOrder {
  trigger: Trigger
  /** Opens the pledge in the order's salt, which proves that the wallet signed this very condition. */
  secret: Hex
  /** Equal parts the order is traded in. */
  runs: number
  /** Seconds between two runs. */
  interval: number
  /** How long to wait for a counterparty before trading with the pool. */
  tableSeconds: number
  /** Makes the mission a round trip. */
  exit?: Exit | undefined
}

export const bytes32 = bytes.refine((value) => size(value) === 32)
const uint = (bits: number) =>
  z
    .string()
    .regex(/^\d{1,78}$/)
    .transform(BigInt)
    .refine((value) => value < 2n ** BigInt(bits))
const smallUint = (bits: number) =>
  z
    .int()
    .min(0)
    .max(2 ** bits - 1)

const price = uint(128).refine((value) => value > 0n)
const priceTriggers = [
  z.strictObject({ kind: z.enum(['price_below', 'price_above']), price }),
  z.strictObject({ kind: z.literal('price_outside'), floor: price, target: price }).refine(({ floor, target }) => floor < target),
] as const
export const priceTriggerSchema = z.discriminatedUnion('kind', priceTriggers)
export const orderSchema = z
  .strictObject({
    account: address,
    poolKey: poolKey.refine(isEthPool),
    zeroForOne: z.boolean(),
    amountIn: uint(128),
    minAmountOut: uint(128),
    units: z.int().min(1).max(MAX_UNITS),
    deadline: uint(64),
    counter: uint(256),
    salt: bytes32,
    gate: z
      .strictObject({ address, sqrtPriceAtMost: uint(160), sqrtPriceAtLeast: uint(160), afterBlock: uint(64), afterOrder: bytes32, secret: bytes32 })
      .optional(),
  })
  // Seaport refuses fractions that do not divide both amounts exactly, and payments of nothing.
  .refine(({ amountIn, minAmountOut, units }) => [amountIn, minAmountOut].every((amount) => amount > 0n && amount % BigInt(units) === 0n))

const ruleSchema: z.ZodType<AgentRule, unknown> = z
  .strictObject({
    trigger: z.discriminatedUnion('kind', [
      ...priceTriggers,
      z.strictObject({ kind: z.literal('schedule') }),
      z.strictObject({ kind: z.literal('judgment'), brief: z.string().max(MAX_BRIEF_LENGTH), diaryKey: bytes32 }),
    ]),
    order: orderSchema,
    secret: bytes32,
    signature: bytes,
    runs: z.int().min(1).max(MAX_RUNS),
    interval: smallUint(32),
    tableSeconds: z.int().min(0).max(86_400),
    exit: z.strictObject({ trigger: priceTriggerSchema, order: orderSchema, secret: bytes32, signature: bytes }).optional(),
  })
  // Runs of a repeated order are too coarse to match with another order, so waiting for one would be in vain.
  .refine(({ order, runs, tableSeconds }) => runs === 1 || (order.units === runs && tableSeconds === 0))
  .refine(({ trigger, interval, tableSeconds }) => trigger.kind !== 'judgment' || (interval >= MIN_JUDGMENT_INTERVAL && tableSeconds === 0))
  .refine(({ order, exit }) => !exit || isRoundTrip(order, exit.order))
  .refine(({ trigger, order }) => !order.gate || isPriceTrigger(trigger))
  // Otherwise someone could sign one condition, send another, and blame the engine for the difference.
  .refine((rule) => isPledged(rule) && (!rule.exit || isPledged(rule.exit)))

function isRoundTrip(buy: AgentOrder, sell: AgentOrder): boolean {
  const isSamePool = JSON.stringify(buy.poolKey) === JSON.stringify(sell.poolKey)
  return buy.zeroForOne && !sell.zeroForOne && buy.account === sell.account && isSamePool
}

/** Writes numbers the way the schemas read them. */
export const toJson = (value: unknown): string => JSON.stringify(value, (_, part) => (typeof part === 'bigint' ? part.toString() : part))

export function serializeRule(rule: AgentRule): Uint8Array {
  return new TextEncoder().encode(toJson(rule))
}

export function parseRule(bytes: Uint8Array): AgentRule {
  try {
    return ruleSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    throw new AppError(400, 'INVALID_RULE', 'The agent rule is malformed')
  }
}
