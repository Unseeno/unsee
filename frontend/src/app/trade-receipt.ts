import { isAddressEqual, type Address, type Hex } from 'viem'
import { z } from 'zod'
import { isPledged, type Pledge } from '../../../backend/src/agent/pledge.ts'
import { bytes32, orderSchema, priceTriggerSchema, toJson } from '../../../backend/src/agent/rule.ts'
import { address } from '../../../backend/src/fields.ts'

/** Proves to anyone when an order was allowed to trade, and which trades it made. */
export interface TradeReceipt {
  operator: Address
  orders: (Pledge & { trades: Hex[] })[]
}

const FORMAT = 'unseeno-trade-receipt-1'
const condition = z.union([priceTriggerSchema, z.strictObject({ kind: z.enum(['schedule', 'judgment']) })])
const receiptSchema = z.strictObject({
  format: z.literal(FORMAT),
  operator: address,
  orders: z
    .array(z.strictObject({ order: orderSchema, trigger: condition, secret: bytes32, trades: z.array(bytes32).max(1_000) }))
    .min(1)
    .max(2),
})

export const writeReceipt = (receipt: TradeReceipt): string => toJson({ format: FORMAT, ...receipt })

export function readReceipt(text: string): TradeReceipt {
  let receipt: TradeReceipt
  try {
    const { operator, orders } = receiptSchema.parse(JSON.parse(text))
    receipt = { operator, orders }
  } catch {
    throw new Error('This file is not a trade receipt')
  }
  if (!receipt.orders.every(isPledged)) throw new Error('The condition in this receipt is not the one that was signed')
  return receipt
}

/** A file can come from anyone, also from someone who wants to blame us. */
export function requireEngine({ operator, orders }: TradeReceipt, engine: Address, priceGate: Address | undefined): void {
  if (!isAddressEqual(operator, engine)) throw new Error('This receipt names another wallet than our engine’s, so it says nothing about us')
  // Behind a contract of their own, anyone could settle an order and say it was us.
  if (!orders.every(({ order: { gate } }) => !gate || (priceGate && isAddressEqual(gate.address, priceGate)))) throw new Error('This receipt names a contract that isn’t ours, so it says nothing about us')
  if (orders[0]!.trades.length === 0) throw new Error('This receipt holds a sale without the buy before it, and nothing in the signatures ties the two')
}
