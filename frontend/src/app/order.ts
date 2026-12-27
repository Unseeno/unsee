import { bytesToHex, type Address, type Hex } from 'viem'
import { pledge, type Pledge } from '../../../backend/src/agent/pledge.ts'
import { MIN_JUDGMENT_INTERVAL, isPriceTrigger, type AgentRule, type PriceTrigger, type Trigger } from '../../../backend/src/agent/rule.ts'
import { FINE_UNITS, type AgentOrder } from '../../../backend/src/chain/agent-order.ts'
import { FEE_ESTIMATE_PERCENT, MIN_VALUE_PER_NETWORK_FEE } from '../../../backend/src/chain/fee-limits.ts'
import type { PoolKey } from '../../../backend/src/chain/pools.ts'
import { gateLimits, type PriceGate } from '../../../backend/src/chain/price-gate.ts'

export type Condition = { kind: 'now' } | { kind: 'falls' | 'rises'; price: bigint } | { kind: 'repeats' } | { kind: 'judged'; brief: string }

/** What the sentence on the screen says. */
export interface MissionDraft {
  side: 'buy' | 'sell'
  /** Wei for a buy, raw tokens for a sell. Spent on every run. */
  amount: bigint
  trigger: Condition
  /** How much worse than the expected price a trade may turn out, fees included. */
  tolerancePercent: number
  runs: number
  everyHours: number
  tableMinutes: number
  days: number
  /** When a buy sells again what it brought in. */
  exit?: PriceTrigger | undefined
  /** Has a contract enforce every price it waits for. The first trade then shows that price to everyone. */
  isGuarded?: boolean | undefined
}

/** A falling price can jump past the floor. Selling late beats not selling, up to this many percent below it. */
export const FLOOR_TOLERANCE_PERCENT = 30

export interface Market {
  account: Address
  poolKey: PoolKey
  /** Wei per whole token. */
  price: bigint
  decimals: number
  /** The account's counter at Seaport. */
  counter: bigint
  /** Unix time in seconds. */
  now: number
}

/** Below this many raw units per step, rounding an order to whole steps would change what it trades. */
const LEAST_PER_UNIT = 1_000n
/** An exit covers this many times the least a buy brings in, because a better price brings in more. */
const EXIT_ROOM = 4n
/** The engine splits a single order that is bigger than its funds. More parts than this would take too long. */
const MAX_PARTS = 20n

/** Everything the engine needs, except for the signatures. An agent that thinks seals its diary to `diaryKey`. */
export function composeMission(draft: MissionDraft, market: Market, diaryKey: Hex): Omit<AgentRule, 'signature' | 'exit'> {
  const { side, tolerancePercent, days } = draft
  const isRepeated = runsOften(draft.trigger)
  const runs = isRepeated ? draft.runs : 1
  const price = triggerPriceOf(draft.trigger, market.price)
  const total = totalOf(draft)
  const order: AgentOrder = {
    account: market.account,
    poolKey: market.poolKey,
    zeroForOne: side === 'buy',
    ...inUnits(total, leastAccepted(side, total, price, market.decimals, tolerancePercent), isRepeated ? runs : undefined),
    deadline: BigInt(market.now + days * 86_400),
    counter: market.counter,
    salt: randomSalt(),
  }
  return {
    ...pledge(order, triggerOf(draft.trigger, price, diaryKey)),
    runs,
    interval: pauseOf(draft),
    tableSeconds: isRepeated ? 0 : draft.tableMinutes * 60,
  }
}

/** The sell that belongs to a buy. The agent trades as much of it as the buy brought in. */
export function composeExit(exit: PriceTrigger, buy: AgentOrder, decimals: number, tolerancePercent: number): AgentOrder {
  const [price, tolerance] =
    exit.kind === 'price_outside' ? [exit.floor, FLOOR_TOLERANCE_PERCENT] : [exit.price, exit.kind === 'price_below' ? FLOOR_TOLERANCE_PERCENT : tolerancePercent]
  const amount = buy.minAmountOut * EXIT_ROOM
  return { ...buy, zeroForOne: false, ...inUnits(amount, leastAccepted('sell', amount, price, decimals, tolerance)), salt: randomSalt() }
}

/** Puts an order that waits for a price behind the contract. Others stay as they are. */
export function guard<Rule extends Pick<Pledge, 'order' | 'trigger'>>(rule: Rule, terms: Pick<PriceGate, 'address' | 'afterBlock' | 'afterOrder'>, decimals: number): Rule {
  if (!isPriceTrigger(rule.trigger)) return rule
  return { ...rule, order: { ...rule.order, gate: { ...terms, ...gateLimits(rule.trigger, decimals), secret: randomSalt() } } }
}

/** Seaport only splits an order into parts that come out even on both sides. Spends no more and accepts no less than asked. */
function inUnits(amount: bigint, least: bigint, wanted?: number): Pick<AgentOrder, 'amountIn' | 'minAmountOut' | 'units'> {
  const isFine = amount / LEAST_PER_UNIT >= FINE_UNITS && least / LEAST_PER_UNIT >= FINE_UNITS
  const units = wanted ?? (isFine ? FINE_UNITS : 1)
  const step = BigInt(units)
  return { amountIn: amount - (amount % step), minAmountOut: ((least + step - 1n) / step || 1n) * step, units }
}

/** Percentages above and below the price of the buy. Zero leaves that side out. */
export function exitFrom(price: bigint, targetPercent: number, floorPercent: number): PriceTrigger | undefined {
  const target = (price * BigInt(100 + targetPercent)) / 100n
  const floor = (price * BigInt(100 - floorPercent)) / 100n
  if (targetPercent && floorPercent) return { kind: 'price_outside', floor, target }
  if (targetPercent) return { kind: 'price_above', price: target }
  return floorPercent ? { kind: 'price_below', price: floor } : undefined
}

const randomSalt = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)))

/** Everything the mission spends if all of it trades. */
export function totalOf({ amount, trigger, runs }: MissionDraft): bigint {
  return runsOften(trigger) ? amount * BigInt(runs) : amount
}

/** The ETH value the engine can trade for this mission, if the mission is bigger than that. The engine lends for every trade. */
export function deskLimit(draft: MissionDraft, price: bigint, decimals: number, funds: bigint): bigint | undefined {
  const limit = runsOften(draft.trigger) ? funds : funds * MAX_PARTS
  return valueOf(draft, price, decimals) > limit ? limit : undefined
}

/** Gas of one trade through the engine, as measured on Ink. */
const TRADE_GAS = 585_000n

/** What a trade has to be worth, in wei, or the engine puts it off until gas is cheaper. */
export function leastTradeAt(gasPrice: bigint): bigint {
  return (TRADE_GAS * gasPrice * FEE_ESTIMATE_PERCENT * MIN_VALUE_PER_NETWORK_FEE) / 100n
}

export function isTiny(draft: MissionDraft, price: bigint, decimals: number, leastTrade: bigint): boolean {
  return valueOf(draft, price, decimals) < leastTrade
}

/** What each run trades, in wei. */
function valueOf({ side, amount }: MissionDraft, price: bigint, decimals: number): bigint {
  return side === 'buy' ? amount : (amount * price) / 10n ** BigInt(decimals)
}

function runsOften({ kind }: Condition): boolean {
  return kind === 'repeats' || kind === 'judged'
}

/** Seconds the engine keeps between two runs. */
function pauseOf({ trigger, everyHours }: MissionDraft): number {
  if (trigger.kind === 'judged') return MIN_JUDGMENT_INTERVAL
  return trigger.kind === 'repeats' ? everyHours * 3_600 : 0
}

/** The price a condition waits for, or the current one if it doesn't wait for any. */
export function triggerPriceOf(condition: Condition, price: bigint): bigint {
  return condition.kind === 'falls' || condition.kind === 'rises' ? condition.price : price
}

/** How the market gets from where it is to a price someone picked. */
export function conditionAt(target: bigint, current: bigint): Condition {
  return { kind: target < current ? 'falls' : 'rises', price: target }
}

function triggerOf(condition: Condition, price: bigint, diaryKey: Hex): Trigger {
  const { kind } = condition
  if (kind === 'judged') return { kind: 'judgment', brief: condition.brief, diaryKey }
  if (kind === 'falls') return { kind: 'price_below', price }
  if (kind === 'rises') return { kind: 'price_above', price }
  return { kind: 'schedule' }
}

function leastAccepted(side: 'buy' | 'sell', amount: bigint, price: bigint, decimals: number, tolerancePercent: number): bigint {
  const token = 10n ** BigInt(decimals)
  const share = BigInt(100 - tolerancePercent)
  return side === 'buy' ? (amount * token * share) / (price * 100n) : (amount * price * share) / (token * 100n)
}
