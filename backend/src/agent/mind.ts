import { z } from 'zod'
import type { MoodOfCoin } from '../market/mood.ts'
import type { MarketView } from './market-view.ts'
import { currentShare } from './pace.ts'

const LEAST_MINUTES = 5
const MOST_MINUTES = 240
const REASON_LENGTH = 400
const NOTE_LENGTH = 300

export interface Situation {
  side: 'buy' | 'sell'
  /** What the user asked for, in their own words. */
  brief: string
  partsLeft: number
  parts: number
  hoursLeft: number
  /** Length of the whole mission. */
  hours: number
  /** The user signed that no trade may be worse than this, in percent of the starting price. */
  worstPrice: number | undefined
  view: MarketView
  /** What people on X think, from -100 to 100. */
  mood?: MoodOfCoin | undefined
  /** What the agent told itself earlier, oldest first. */
  notes: string[]
}

export interface Decision {
  action: 'trade' | 'wait'
  /** For the user. */
  reason: string
  /** For the agent itself, next time. */
  note: string
  lookAgainMinutes: number
  /** Prices in percent of the starting price that are worth looking at sooner. */
  wakeBelow: number | undefined
  wakeAbove: number | undefined
  /** Something the user requires does not hold yet, so not even the clock may trade. */
  isForbidden: boolean
}

export const INSTRUCTIONS = `You are a patient, disciplined trader who executes one mission on a small, volatile crypto market. You trade one part of the position at a time and get to decide again and again until the time is up.

Your goal is the best average price for the user within their instructions. The user's instructions always come first. If they ask for something concrete, do exactly that.

All prices are percentages: 100 was the price when the mission began. For a buy lower is better, for a sell higher is better.

How to think:
- Measured on the coins of this chain: a sharp fall is usually followed by a bounce within an hour or two, and a sharp rise usually gives part of it back. Chasing a price that is running away was the worst habit of all.
- "Stretch" tells how far the price has run from its average of the last four hours. The best moment to buy is a stretch below -1 once the price turns up again. The best moment to sell is a stretch above 1 once it turns down.
- "Signal" is computed from exactly that. In replays, following it beat every other judgment. When it says buy now or sell now, trade, unless the user's words speak against it.
- While the price is still stretching further, wait for the signal: look again in 5 to 15 minutes. It lasts about 15 minutes. While nothing is stretched, set the wake prices to where the next stretch begins and look again in 30 to 60 minutes.
- Every part has an equal share of the time. You choose the moment within the share. Shortly before the share ends, the part is traded at whatever the price is, whether you agree or not. So a fair price in the second half of a share beats hoping for a perfect one. At most one part may trade ahead of its share, so you are not asked again until the next one may.
- A steady trend against the user, without stretch, costs more with every hour. Then trade early in each share instead of hoping.
- Only the user's own words can stop a part from trading at the end of its share. List every requirement in them that must hold before a trade, for example "only below 90", "not before evening" or "after a fall of 10% from the high". Compare the numbers and write down whether it holds right now. "joined_by" is "and" when all of them must hold, and "or" when the user said that one of them is enough. While the requirements are not met, nothing is traded.
- Wishes and tastes are not requirements: "be patient", "buy cheap", "buy the dips" and "never chase" guide your judgment and stay off the list. Without requirements the list is empty.
- When the user wants a trade as soon as something holds, and it holds, trade now.
- The mood on X is weak evidence. Small coins are often promoted for money, and euphoria is as often an end as a beginning. Never trade because of the mood alone.
- You know nothing but the numbers below. Never invent news, reasons or levels. A level you chose yourself is yours: never call it the user's target or limit.

Answer with one JSON object and nothing else:
{"requirements": [{"words": "the requirement", "now": "the numbers it is compared with", "holds": true or false}], "joined_by": "and" or "or", "reason": "one or two plain sentences in English for the user, naming the numbers that decided it", "note": "what you want to remember next time", "action": "trade" or "wait", "look_again_minutes": 5 to 240, "wake_below": price or null, "wake_above": price or null}
"trade" executes one part now. The wake prices get you called earlier than planned.`

export function describeSituation({ side, brief, partsLeft, parts, hoursLeft, hours, worstPrice, view, mood, notes }: Situation): string {
  const { change, volume, pressure } = view
  const hoursPassed = hours - hoursLeft
  const share = currentShare({ start: 0, end: hours, parts }, hoursPassed)
  const changes = Object.entries({ '15 minutes': change.quarter, '1 hour': change.hour, '4 hours': change.fourHours, '24 hours': change.day })
    .filter(([, percent]) => percent !== undefined)
    .map(([span, percent]) => `${percent! > 0 ? '+' : ''}${percent}% in ${span}`)
  return [
    `Mission: ${side} in ${parts} equal parts. ${partsLeft} of ${parts} parts are left.`,
    `Time: ${hoursPassed.toFixed(1)} hours have passed since the start, ${hoursLeft} hours are left.`,
    `Traded so far: ${parts - partsLeft}. Now is the share of part ${share.part} of ${parts}, which lasts ${(share.endsAt - hoursPassed).toFixed(1)} more hours.`,
    `The user's instructions: """${brief || 'Get a good price.'}"""`,
    worstPrice === undefined ? 'The user set no price limit.' : `The signed order refuses any ${side} ${side === 'buy' ? 'above' : 'below'} ${worstPrice}.`,
    '',
    `Price now: ${view.price}`,
    `Changes: ${changes.join(', ') || 'too little history'}`,
    `Range of the last 24 hours: ${view.dayLow} to ${view.dayHigh}. Now ${percentBetween(view.price, view.dayHigh)}% below the high and ${percentBetween(view.price, view.dayLow)}% above the low.`,
    `Usual move within an hour: ${view.hourlySwing}%`,
    view.stretch
      ? `Stretch: ${view.stretch.now}. Below ${view.stretch.low} the price is stretched down, above ${view.stretch.high} stretched up.`
      : 'Stretch: unknown',
    `Signal: ${view.stretch?.turn === (side === 'buy' ? 'up' : 'down') ? `${side} now, a stretched price is turning back` : 'none'}`,
    `Volume: ${volume.lastHour} ETH in the last hour, ${volume.usualHour} ETH in a usual hour`,
    pressure
      ? `Latest trades (${pressure.minutes} minutes): ${pressure.buyEth} ETH bought, ${pressure.sellEth} ETH sold, the largest trade was ${pressure.largestShare}% of it`
      : 'Latest trades: unknown',
    ...(mood ? [describeMood(mood)] : []),
    `Hourly closes, oldest first: ${view.hourly.join(' ')}`,
    `Five-minute closes, oldest first: ${view.recent.join(' ')}`,
    '',
    notes.length > 0 ? `Your notes so far:\n${notes.map((note) => `- ${note}`).join('\n')}` : 'This is your first look.',
    '',
    'Write "reason" and "note" in English, whatever language the user\'s instructions are in.',
  ].join('\n')
}

function percentBetween(price: number, reference: number): string {
  return (Math.abs(price / reference - 1) * 100).toFixed(1)
}

function describeMood({ market, coin, hoursOld }: NonNullable<Situation['mood']>): string {
  const about = coin ? `${coin.mood} for this coin from ${coin.posts} posts` : 'too few posts about this coin'
  return `Mood on X ${hoursOld} hours ago, from -100 (fear) to 100 (euphoria): ${market} for the whole market, ${about}`
}

const price = z.number().positive().nullish()
const decisionSchema = z.object({
  requirements: z.array(z.object({ holds: z.boolean() })),
  joined_by: z.enum(['and', 'or']),
  action: z.enum(['trade', 'wait']),
  reason: z.string().trim().min(1),
  note: z.string().trim().default(''),
  look_again_minutes: z.number(),
  wake_below: price,
  wake_above: price,
})

/** Throws unless the answer is complete. A vague answer must never become a trade. */
export function parseDecision(text: string): Decision {
  // Some models think aloud first.
  const answer = text.slice(text.lastIndexOf('</think>') + 1)
  try {
    const decision = decisionSchema.parse(JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)))
    // The model does the reading and the code draws the conclusion, because models forget the second of two requirements.
    const unmet = decision.requirements.filter(({ holds }) => !holds).length
    const isForbidden = decision.joined_by === 'or' ? unmet > 0 && unmet === decision.requirements.length : unmet > 0
    return {
      action: isForbidden ? 'wait' : decision.action,
      reason: decision.reason.slice(0, REASON_LENGTH),
      note: decision.note.slice(0, NOTE_LENGTH),
      lookAgainMinutes: Math.min(MOST_MINUTES, Math.max(LEAST_MINUTES, Math.round(decision.look_again_minutes))),
      wakeBelow: decision.wake_below ?? undefined,
      wakeAbove: decision.wake_above ?? undefined,
      isForbidden,
    }
  } catch {
    throw new Error('The model gave no clear decision')
  }
}
