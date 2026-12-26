import { formatEther, type Address, type Hex } from 'viem'
import { poolIdOf } from '../chain/pools.ts'
import { openSealed, seal, type SealKeys } from '../crypto/sealed-box.ts'
import type { PoolView } from '../market/market.ts'
import type { Job } from './jobs.ts'
import { observe } from './market-view.ts'
import type { MindStore } from './mind-store.ts'
import { describeSituation, INSTRUCTIONS, parseDecision, type Decision, type Situation } from './mind.ts'
import { earliestTrade, isOverdue, lastCall, type Pace } from './pace.ts'
import type { AgentRule, Judgment } from './rule.ts'

const MINUTE = 60
const HOUR = 3_600
const DAY = 86_400
const RETRY_SECONDS = 5 * MINUTE
/** Longer than a round of the engine, shorter than the vault's pause between two parts. */
const DECISION_SECONDS = 4 * MINUTE
/** Bars that are further from the chain's price than this are late or wrong. */
const MAX_PRICE_GAP = 0.05
const WAKE_CONFIRMATIONS = 2
const MAX_PARALLEL_THOUGHTS = 8
const MAX_NOTES = 8
const FIRST_THOUGHTS = 24
const THOUGHTS_PER_DAY = 144

export interface MarketNews extends Pick<PoolView, 'bars' | 'trades'> {
  mood: Situation['mood']
}

/** One page of the diary, as the user reads it. */
export interface DiaryEntry {
  /** Unix seconds. */
  at: number
  action: Decision['action']
  /** Percent of the price at the start. */
  price: number
  reason: string
  /** The model wanted to wait, but the part's share of the time was over. */
  isDue: boolean
}

interface Memory {
  startedAt: number
  /** In ETH. */
  startPrice: number
  thoughts: number
  notes: string[]
  lookAt: number
  /** Wake prices count from here on, so a restless answer cannot use up the budget. */
  wakeAt: number
  wakeBelow?: number | undefined
  wakeAbove?: number | undefined
  /** The model wants one part traded while this many are done. */
  decision?: { runsDone: number; until: number } | undefined
}

interface Moment {
  /** Block time. */
  now: number
  /** Wei per whole token, from the chain. */
  price: bigint
  tokenDecimals: number
  runsDone: number
}

interface ThinkerOptions {
  minds: MindStore
  keys: SealKeys
  news: (poolId: Hex, token: Address) => Promise<MarketNews>
  ask: (instructions: string, question: string) => Promise<string>
}

/** Lets a model decide when each part of a signed order is traded. The order's own limits stay out of its reach. */
export class Thinker {
  readonly #options: ThinkerOptions
  readonly #memories = new Map<string, Memory>()
  readonly #thoughts = new Map<string, Promise<void>>()
  readonly #wakeCounts = new Map<string, number>()

  constructor(options: ThinkerOptions) {
    this.#options = options
  }

  /** Never waits for the model. A decision counts from the next call on. */
  async wantsTrade(job: Job, rule: AgentRule, moment: Moment): Promise<boolean> {
    const memory = await this.#recall(job.id, moment)
    const { decision } = memory
    if (decision && moment.now <= decision.until && moment.runsDone === decision.runsDone) return true
    if (!this.#thoughts.has(job.id) && this.#thoughts.size < MAX_PARALLEL_THOUGHTS && this.#isTime(job.id, memory, moment)) {
      const thought = this.#think(job, rule, memory, moment).catch(() => {
        // The error may contain what the user asked for.
        console.warn('An agent could not make up its mind and will try again')
        memory.lookAt = moment.now + RETRY_SECONDS
      })
      this.#thoughts.set(job.id, thought.finally(() => this.#thoughts.delete(job.id)))
    }
    return false
  }

  /** Resolves when no thought is running. */
  async idle(): Promise<void> {
    await Promise.all(this.#thoughts.values())
  }

  forgetAllExcept(activeIds: ReadonlySet<string>): void {
    for (const state of [this.#memories, this.#wakeCounts]) {
      for (const id of state.keys()) if (!activeIds.has(id)) state.delete(id)
    }
  }

  #isTime(id: string, memory: Memory, { now, price }: Moment): boolean {
    const budget = FIRST_THOUGHTS + ((now - memory.startedAt) / DAY) * THOUGHTS_PER_DAY
    if (memory.thoughts >= budget) return false
    if (now >= memory.lookAt) return true
    if (now < memory.wakeAt) return false
    const current = percentOf(price, memory)
    const isAwake = current <= (memory.wakeBelow ?? 0) || current >= (memory.wakeAbove ?? Infinity)
    const count = isAwake ? (this.#wakeCounts.get(id) ?? 0) + 1 : 0
    this.#wakeCounts.set(id, count)
    return count >= WAKE_CONFIRMATIONS
  }

  async #think(job: Job, rule: AgentRule, memory: Memory, { now, price, tokenDecimals, runsDone }: Moment): Promise<void> {
    const { minds, keys, news, ask } = this.#options
    const { order, runs } = rule
    const { brief, diaryKey } = rule.trigger as Judgment
    this.#wakeCounts.delete(job.id)
    const { bars, trades, mood } = await news(poolIdOf(order.poolKey), order.poolKey.currency1)
    const view = observe({ bars, trades, startPrice: memory.startPrice, now })
    const current = percentOf(price, memory)
    if (Math.abs(view.price / current - 1) > MAX_PRICE_GAP) throw new Error('The market data does not match the chain')

    const pace: Pace = { start: memory.startedAt, end: Math.min(Number(order.deadline), job.expiresAt), parts: runs }
    const worstPrice = worstPriceOf(order, tokenDecimals)
    memory.thoughts++
    const answer = await ask(
      INSTRUCTIONS,
      describeSituation({
        side: order.zeroForOne ? 'buy' : 'sell',
        brief,
        partsLeft: runs - runsDone,
        parts: runs,
        hoursLeft: roundTo((pace.end - now) / HOUR, 1),
        hours: roundTo((pace.end - pace.start) / HOUR, 1),
        worstPrice: worstPrice === undefined ? undefined : percentOf(worstPrice, memory),
        view,
        mood,
        notes: memory.notes,
      }),
    )
    const decision = parseDecision(answer)
    const isDue = decision.action === 'wait' && !decision.isForbidden && isOverdue(pace, runsDone, now)
    const action = isDue ? 'trade' : decision.action
    const verb = isDue ? 'one part traded because its share was over' : action === 'trade' ? 'chose to trade one part' : 'waited'
    const restsUntil = Math.max(now + RETRY_SECONDS, earliestTrade(pace, action === 'trade' ? runsDone + 1 : runsDone))
    Object.assign(memory, {
      notes: [...memory.notes, `${roundTo((now - memory.startedAt) / HOUR, 1)}h, price ${view.price}, ${verb}: ${decision.note}`].slice(-MAX_NOTES),
      lookAt: Math.max(restsUntil, Math.min(now + decision.lookAgainMinutes * MINUTE, nextCall(pace, now))),
      wakeAt: restsUntil,
      wakeBelow: decision.wakeBelow,
      wakeAbove: decision.wakeAbove,
      decision: action === 'trade' ? { runsDone, until: now + DECISION_SECONDS } : undefined,
    } satisfies Partial<Memory>)

    const entry: DiaryEntry = { at: now, action, price: view.price, reason: decision.reason, isDue }
    const [sealedMemory, page] = await Promise.all([seal(keys.publicKey, encode(memory)), seal(diaryKey, encode(entry))])
    minds.remember(job.id, sealedMemory)
    minds.write(job.id, page)
  }

  async #recall(id: string, { now, price }: Moment): Promise<Memory> {
    let memory = this.#memories.get(id)
    if (!memory) {
      const sealed = this.#options.minds.recall(id)
      memory = sealed
        ? (JSON.parse(new TextDecoder().decode(await openSealed(this.#options.keys, sealed))) as Memory)
        : { startedAt: now, startPrice: Number(formatEther(price)), thoughts: 0, notes: [], lookAt: now, wakeAt: now }
      this.#memories.set(id, memory)
    }
    return memory
  }
}

/** The next moment at which a part may be overdue. */
function nextCall(pace: Pace, now: number): number {
  const call = lastCall(pace, now)
  return now < call ? call : lastCall(pace, call + (pace.end - pace.start) / pace.parts)
}

/** What people on X think of this coin, as the agent is told. */

/** The most a buy may pay, or the least a sale may bring, in wei per whole token. Undefined without a limit. */
function worstPriceOf({ zeroForOne, amountIn, minAmountOut }: AgentRule['order'], tokenDecimals: number): bigint | undefined {
  if (minAmountOut === 0n || amountIn === 0n) return undefined
  const one = 10n ** BigInt(tokenDecimals)
  return zeroForOne ? (amountIn * one) / minAmountOut : (minAmountOut * one) / amountIn
}

function percentOf(price: bigint, { startPrice }: Memory): number {
  return roundTo((Number(formatEther(price)) / startPrice) * 100, 2)
}

function roundTo(value: number, digits: number): number {
  return Number(value.toFixed(digits))
}

function encode(value: object): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value))
}
