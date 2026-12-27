import { encodeAbiParameters, keccak256, type Address, type Hex } from 'viem'
import { z } from 'zod'
import { bytes32, orderSchema, priceTriggerSchema, toJson, type PriceTrigger } from '../../../backend/src/agent/rule.ts'
import type { AgentOrder } from '../../../backend/src/chain/agent-order.ts'
import { address } from '../../../backend/src/fields.ts'

/**
 * An order whose signature covers its condition too. Seaport lets the signer choose the salt, so it holds a hash of the
 * condition and a secret. The chain shows the hash, and whoever knows the secret can prove later what was agreed.
 */
export interface PledgedOrder {
  order: AgentOrder
  /** Orders without a price to wait for have neither of these. */
  trigger?: PriceTrigger | undefined
  secret?: Hex | undefined
}

/** Proves to anyone when an order was allowed to trade, and which trades it made. */
export interface TradeReceipt {
  operator: Address
  orders: (PledgedOrder & { trades: Hex[] })[]
}

/** Turns the order's random salt into the secret of its pledge. */
export function pledge(order: AgentOrder, trigger: PriceTrigger | undefined): PledgedOrder {
  if (!trigger) return { order }
  return { order: { ...order, salt: pledgeOf(trigger, order.salt) }, trigger, secret: order.salt }
}

export function isPledged({ order, trigger, secret }: PledgedOrder): boolean {
  return trigger !== undefined && secret !== undefined && pledgeOf(trigger, secret) === order.salt
}

function pledgeOf(trigger: PriceTrigger, secret: Hex): Hex {
  const [low, high] = trigger.kind === 'price_outside' ? [trigger.floor, trigger.target] : [trigger.price, 0n]
  const parts = [{ type: 'string' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }] as const
  return keccak256(encodeAbiParameters(parts, [trigger.kind, low, high, secret]))
}

const FORMAT = 'unseeno-trade-receipt-1'
const receiptSchema = z.strictObject({
  format: z.literal(FORMAT),
  operator: address,
  orders: z
    .array(z.strictObject({ order: orderSchema, trigger: priceTriggerSchema.optional(), secret: bytes32.optional(), trades: z.array(bytes32).max(1_000) }))
    .min(1)
    .max(2),
})

export const writeReceipt = (receipt: TradeReceipt): string => toJson({ format: FORMAT, ...receipt })

export function readReceipt(text: string): TradeReceipt {
  try {
    const { operator, orders } = receiptSchema.parse(JSON.parse(text))
    return { operator, orders }
  } catch {
    throw new Error('This file is not a trade receipt')
  }
}
