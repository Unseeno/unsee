import type { Hex } from 'viem'
import { isPriceReached, type PriceTrigger } from '../../../backend/src/agent/rule.ts'
import { formatEthPrice } from './units.ts'

/** One finished trade, as the chain shows it to anyone. */
export interface TradeFacts {
  hash: Hex
  /** What the pool asked in the minute before the trade, in wei per whole token. Oldest first, never empty. */
  prices: bigint[]
  /** Whether it paid ETH for tokens. */
  isBuy: boolean
  spent: bigint
  received: bigint
}

/** The trades of one signed order, and the price it had to wait for. */
interface Leg {
  trigger?: PriceTrigger | undefined
  trades: TradeFacts[]
}

/** What this browser found out about the engine's work, without asking the server. */
export interface Proof {
  /** `none` when no order waited for a price, and `unbought` when a round trip sold although its buy never ran. */
  condition: 'held' | 'broken' | 'unbought' | 'none'
  /** A trade that ran although the pool never showed the price it had to wait for. */
  early?: Hex | undefined
  /** How much arrived, in percent of what the pool's last price before each trade promised. */
  keptPercent: number
}

export function prove(legs: Leg[], decimals: number): Proof {
  const early = legs
    .flatMap(({ trigger, trades }) => (trigger ? trades.filter(({ prices }) => !prices.some((price) => isPriceReached(trigger, price))) : []))
    .at(0)?.hash
  const waited = legs.some(({ trigger, trades }) => trigger && trades.length > 0)

  const inWei = (tokens: bigint, price: bigint) => (tokens * price) / 10n ** BigInt(decimals)
  let promised = 0n
  let arrived = 0n
  for (const { prices, isBuy, spent, received } of legs.flatMap(({ trades }) => trades)) {
    const price = prices.at(-1)!
    promised += isBuy ? spent : inWei(spent, price)
    arrived += isBuy ? inWei(received, price) : received
  }
  const keptPercent = promised === 0n ? 0 : Number((arrived * 10_000n) / promised) / 100
  return { condition: early ? 'broken' : waited ? 'held' : 'none', early, keptPercent }
}

export function conditionText(trigger: PriceTrigger): string {
  if (trigger.kind === 'price_outside') return `at or below ${formatEthPrice(trigger.floor)} ETH, or at or above ${formatEthPrice(trigger.target)} ETH`
  return `at or ${trigger.kind === 'price_below' ? 'below' : 'above'} ${formatEthPrice(trigger.price)} ETH`
}

export function proofText({ condition, keptPercent }: Proof): string {
  if (condition === 'unbought') return 'Checked on the chain: this sold coins although the buy before it never ran. It should not have run.'
  if (condition === 'broken') return 'Checked on the chain: the pool’s price never reached the signed condition in the minute before this trade. It should not have run.'
  const kept = `${keptPercent}% of what the pool’s price promised just before has arrived. The rest is pool fees, price impact, our fee and network cost.`
  return condition === 'held' ? `Checked on the chain: the price had reached the signed condition before the trade ran. ${kept}` : `Checked on the chain: ${kept}`
}
