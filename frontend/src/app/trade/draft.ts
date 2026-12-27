import { computed, signal } from '@preact/signals'
import { conditionAt, exitFrom, triggerPriceOf, type Condition, type MissionDraft } from '../order.ts'
import { toEth, toWei } from '../units.ts'

export type When = 'judged' | 'price' | 'now' | 'repeats'

export interface Draft {
  side: 'buy' | 'sell'
  amount: string
  when: When
  /** What the AI is told, in the visitor's words. */
  brief: string
  /** How many trades the AI may split the amount into. */
  parts: number
  tolerancePercent: number
  runs: number
  everyHours: number
  tableMinutes: number
  days: number
  /** When a buy sells again, in percent above and below its price. Zero means never. */
  targetPercent: number
  floorPercent: number
  /** Whether a contract enforces the prices it waits for, which shows them after the first trade. */
  isGuarded: boolean
  /** How many wallets made for this buy share it. Zero means the current one pays. */
  newWallets: number
}

/** What the ticket says. It never leaves this tab before it is signed and encrypted. */
export const draft = signal<Draft>({
  side: 'buy',
  amount: '0.01',
  when: 'price',
  brief: '',
  parts: 4,
  tolerancePercent: 10,
  runs: 5,
  everyHours: 24,
  tableMinutes: 0,
  days: 7,
  targetPercent: 0,
  floorPercent: 0,
  isGuarded: false,
  newWallets: 0,
})

/** Wei per whole token, read from the pool. */
export const currentPrice = signal<bigint | undefined>(undefined)
const pickedPrice = signal<bigint | undefined>(undefined)

/** A buy starts out waiting for a dip and a sell for a rise, until the visitor picks a price. */
export const waitsAt = computed(() => {
  const price = currentPrice.value
  if (price === undefined || draft.value.when !== 'price') return undefined
  return pickedPrice.value ?? (price * (draft.value.side === 'buy' ? 85n : 130n)) / 100n
})

export function change(part: Partial<Draft>): void {
  if (part.side && part.side !== draft.value.side) pickedPrice.value = undefined
  draft.value = { ...draft.value, ...part }
}

/** An AI needs room to move and is paid by the day. A plain order costs little and keeps its price. */
export function changeWhen(when: When): void {
  const wasJudged = draft.value.when === 'judged'
  if (when === 'judged' && !wasJudged) change({ when, tolerancePercent: 20, days: 1 })
  else if (when !== 'judged' && wasJudged) change({ when, tolerancePercent: 10, days: 7 })
  else change({ when })
}

/** Keeps four digits, which is finer than a finger on a chart. */
export function pickPrice(price: number): void {
  if (!Number.isFinite(price) || price <= 0) return
  const wei = toWei(Number(price.toPrecision(4)))
  if (wei > 0n) pickedPrice.value = wei
}

/** Moves the price to a distance from the current one, in percent. */
export function pickDistance(percent: number): void {
  if (currentPrice.value) pickPrice(toEth(currentPrice.value) * (1 + percent / 100))
}

/** Everything about another coin's price is worthless here. */
export function startOver(): void {
  pickedPrice.value = undefined
  currentPrice.value = undefined
}

export function distanceOf(price: bigint, current: bigint): number {
  return (toEth(price) / toEth(current) - 1) * 100
}

/** What the mission waits for, or undefined until there is a price to measure it from. */
export function conditionOf({ when, brief }: Draft): Condition | undefined {
  if (when === 'judged') return { kind: when, brief: brief.trim() }
  if (when !== 'price') return { kind: when }
  const [target, current] = [waitsAt.value, currentPrice.value]
  return target && current ? conditionAt(target, current) : undefined
}

/** What the ticket comes to at this price. `amount` is everything it spends. */
export function missionOf(current: Draft, trigger: Condition, amount: bigint, price: bigint): MissionDraft {
  const { side, when, parts, runs, tolerancePercent, everyHours, tableMinutes, days } = current
  const isJudged = when === 'judged'
  const exit = canSellAgain(current) ? exitFrom(triggerPriceOf(trigger, price), current.targetPercent, current.floorPercent) : undefined
  return {
    side,
    amount: isJudged ? amount / BigInt(parts) : amount,
    trigger,
    tolerancePercent,
    runs: isJudged ? parts : runs,
    everyHours,
    tableMinutes,
    days,
    exit,
    isGuarded: current.isGuarded && waitsForPrice(current) && !isSplit(current),
  }
}

/** Whether anything in it depends on a price. */
export function waitsForPrice(current: Draft): boolean {
  return current.when === 'price' || (canSellAgain(current) && (current.targetPercent > 0 || current.floorPercent > 0))
}

/** Whether several new wallets share the buy. Equal prices in public would show that they belong together. */
export function isSplit({ side, newWallets }: Draft): boolean {
  return side === 'buy' && newWallets > 1
}

/** A repeated buy never ends at one price, so there is nothing to measure its profit from. */
export function canSellAgain({ side, when }: Draft): boolean {
  return side === 'buy' && when !== 'repeats'
}
