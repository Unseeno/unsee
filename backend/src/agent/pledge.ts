import { encodeAbiParameters, keccak256, type Hex } from 'viem'
import type { AgentOrder } from '../chain/agent-order.ts'
import type { PriceTrigger } from './rule.ts'

/** When an order may trade. What an AI is told stays between it and the user, so only its kind is signed. */
export type Condition = PriceTrigger | { kind: 'schedule' | 'judgment' }

/**
 * An order whose signature covers its condition too. Seaport lets the signer choose the salt, so it holds a hash of the
 * condition and a secret. The chain shows the hash, and whoever knows the secret can prove later what was agreed.
 */
export interface Pledge<Agreed extends Condition = Condition> {
  order: AgentOrder
  trigger: Agreed
  secret: Hex
}

/** Turns the order's random salt into the secret of its pledge. */
export function pledge<Agreed extends Condition>(order: AgentOrder, trigger: Agreed): Pledge<Agreed> {
  return { order: { ...order, salt: hashOf(trigger, order.salt) }, trigger, secret: order.salt }
}

export function isPledged({ order, trigger, secret }: Pledge): boolean {
  return hashOf(trigger, secret) === order.salt
}

const DOMAIN = 'unseeno-condition-1'
const PARTS = [{ type: 'string' }, { type: 'string' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'bytes32' }] as const

function hashOf(trigger: Condition, secret: Hex): Hex {
  const [low, high] = limitsOf(trigger)
  return keccak256(encodeAbiParameters(PARTS, [DOMAIN, trigger.kind, low, high, secret]))
}

function limitsOf(trigger: Condition): [bigint, bigint] {
  if (trigger.kind === 'price_outside') return [trigger.floor, trigger.target]
  return 'price' in trigger ? [trigger.price, 0n] : [0n, 0n]
}
