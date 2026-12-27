import { isAddressEqual } from 'viem'
import type { Mission } from '../belongings.ts'
import { isSold, type MissionReport } from '../mission-reports.ts'
import { FLOOR_TOLERANCE_PERCENT, triggerPriceOf, type MissionDraft } from '../order.ts'
import { WETH, type Token } from '../tokens.ts'
import { describeAmount, formatChange, formatEthPrice, plural, timeLeft } from '../units.ts'
import { distanceOf } from './draft.ts'

export type ReportedMission = Pick<Mission, 'runs' | 'expiresAt' | 'exitHash' | 'spends' | 'receives'>

/** Missions pay with WETH. */
export const lineTitle = ({ spends }: Pick<Mission, 'spends'>): string => (spends.address === WETH.address ? 'Your buy' : 'Your sell')

function tradeText({ spends, receives }: ReportedMission, report: MissionReport | undefined): string {
  if (report?.spent === undefined || report.received === undefined) return ''
  const swap = `Everyone can see that you swapped ${describeAmount(report.spent, spends)} for ${describeAmount(report.received, receives)}`
  const { sale, spent } = report
  if (!sale) return `${swap}.`
  const returned = describeAmount(sale.returned, spends)
  if (!isSold(report)) return `${swap}, and sold ${describeAmount(sale.sold, receives)} of it for ${returned} so far.`
  const result = formatChange((Number(sale.returned) / Number(spent) - 1) * 100)
  return `${swap}, and sold again for ${returned}. That is ${result}, fees included.`
}

/** What the card of a mission says. `now` is in Unix seconds. */
export function reportText(mission: ReportedMission, report: MissionReport | undefined, now: number): string {
  const { runs, expiresAt, exitHash } = mission
  const trade = tradeText(mission, report)
  switch (report?.status) {
    case undefined:
    case 'active': {
      // The sale is on the chain a moment before the server closes the mission.
      if (report && isSold(report)) return trade
      const left = timeLeft(expiresAt - now)
      if (report?.sale) return `${trade} ${left} left.`
      if (exitHash && report?.received) return `${trade} Now it watches your exit. ${left} left.`
      if (runs > 1) return `${report?.runs ?? 0} of ${runs} runs done. ${left} left.`
      return trade ? `${trade} The rest is still waiting. ${left} left.` : `Waiting in the dark. ${left} left.`
    }
    case 'done':
      return `Done, and the rule is erased. ${trade}`
    case 'stopped':
      return `Stopped. Our server has erased the rule. ${trade}`
    case 'invalid':
      return 'The engine could not use this order, so it erased it. Nothing was traded.'
    case 'expired':
    case 'gone':
      return `Time is up and the rule is erased. ${trade || 'Nothing was traded.'}`
  }
}

/** Why a trade may not run although its moment has come. `leastTrade` is what the engine asks a trade to be worth. */
export function feeNote(mission: Pick<Mission, 'runs' | 'swaps'>, report: MissionReport | undefined, leastTrade: bigint): string | undefined {
  const value = nextTradeValue(mission, report)
  if (!value || value >= leastTrade) return undefined
  return 'Right now, Ink’s network fee is too high for a trade this small. Our engine may hold it back until the fee falls, even when its moment has come.'
}

/** About what the next trade is worth, in wei. A sale counts for the least it has to bring. */
function nextTradeValue({ runs, swaps: [entry, exit] }: Pick<Mission, 'runs' | 'swaps'>, report: MissionReport | undefined): bigint {
  if (!entry || (report && report.status !== 'active')) return 0n
  const { gives, wants } = entry
  const spent = report?.spent ?? 0n
  if (exit && report?.received) return spent
  const isBuy = isAddressEqual(gives.token, WETH.address)
  const total = isBuy ? gives.amount : wants.reduce((sum, { token, amount }) => (isAddressEqual(token, WETH.address) ? sum + amount : sum), 0n)
  return runs > 1 ? total / BigInt(runs) : (total * (gives.amount - spent)) / gives.amount
}

/** What a round trip can't promise. */
export function exitNote({ exit, trigger, days, tolerancePercent }: MissionDraft, price: bigint): string {
  const from = `The percentages count from ${formatEthPrice(triggerPriceOf(trigger, price))} ETH, before fees.`
  const limit =
    exit?.kind === 'price_above'
      ? `It never sells more than ${tolerancePercent}% below your target.`
      : `A crash can jump past your floor. Then it sells for less, but never more than ${FLOOR_TOLERANCE_PERCENT}% below it. If the price falls further at once, you keep the coins.`
  return `${from} ${limit} After ${plural(days, 'day')} it stops watching, and unsold coins stay in your wallet.`
}

export function describeMission(mission: MissionDraft, token: Token, price: bigint): string {
  const { exit } = mission
  const entry = describeTrade(mission, token, price)
  if (!exit) return entry
  const distance = (at: bigint) => formatChange(distanceOf(at, triggerPriceOf(mission.trigger, price)))
  const at = exit.kind === 'price_outside' ? `${distance(exit.target)} or ${distance(exit.floor)}` : distance(exit.price)
  return `${entry}. Then sell at ${at}`
}

function describeTrade({ side, amount, trigger, runs, everyHours }: MissionDraft, token: Token, price: bigint): string {
  if (trigger.kind === 'judged') {
    const total = describeAmount(amount * BigInt(runs), side === 'buy' ? WETH : token)
    const goal = side === 'buy' ? `Buy ${token.symbol} with ${total}` : `Sell ${total}`
    return `${goal} in ${runs} parts, whenever the AI sees a good moment${trigger.brief && `. “${trigger.brief}”`}`
  }
  const deal = side === 'buy' ? `Buy ${token.symbol} with ${describeAmount(amount, WETH)}` : `Sell ${describeAmount(amount, token)}`
  if (trigger.kind === 'now') return `${deal} right now`
  if (trigger.kind === 'repeats') return `${deal}, ${runs} times, ${plural(everyHours, 'hour')} apart`
  return `${deal} once it ${trigger.kind} to ${formatEthPrice(triggerPriceOf(trigger, price))} ETH`
}
