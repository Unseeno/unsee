import { erc20Abi, isAddressEqual, recoverTypedDataAddress, size, type Address, type Hex } from 'viem'
import { portionOf, tokensOf, toSwap, type AgentOrder, type SignedOrder } from '../chain/agent-order.ts'
import type { InkClient } from '../chain/client.ts'
import { provePrice, type PastPrice } from '../chain/past-price.ts'
import { ethValueOf, poolIdOf, priceInEth, readSqrtPrice } from '../chain/pools.ts'
import { encodeEvidence } from '../chain/price-gate.ts'
import { hashSwap, readSettlement, swapTypedData } from '../chain/seaport.ts'
import { receivedBy } from '../chain/token-receipts.ts'
import { mapLimited } from '../concurrency.ts'
import { openSealed, seal, type SealKeys } from '../crypto/sealed-box.ts'
import { BlindTable, type Seat } from './blind-table.ts'
import type { Job, JobStatus, JobStore } from './jobs.ts'
import type { Operator } from './operator.ts'
import { lowestWithTolerance } from './price-tolerance.ts'
import { isPriceReached, parseRule, type AgentRule, type Trigger } from './rule.ts'
import type { Thinker } from './thinker.ts'
import { amountSwapped, poolTradeCalls, type Desk } from './trade-calls.ts'

/** One-block price spikes are cheap to create, so a price must hold for this many checks. */
const REQUIRED_CONFIRMATIONS = 2
const PARALLEL_CHECKS = 20
/** Keeps a round short, so new triggers are noticed in time even when one pool has a long queue. */
const MAX_TRADES_PER_POOL = 5
/** Seconds to wait after a reverted transaction, multiplied by this for every further one in a row. */
const RETRY_BACKOFF = 4
/** By then a transaction without a receipt has been included or dropped. */
const UNKNOWN_RESULT_SECONDS = 60
/** The network may cost at most one part in this many of what is traded. */
const MIN_VALUE_PER_NETWORK_FEE = 50n
/** Smaller remainders are not worth a transaction. */
const NEGLIGIBLE_PERCENT = 1
const SIGNATURE_BYTES = 65

type EndStatus = Exclude<JobStatus, 'active'>

/** Failures that can never turn into a trade later. Every other one is retried. */
const FINAL_FAILURES: Record<string, EndStatus> = {
  OrderIsCancelled: 'stopped',
  // The signature was valid when the job started, so the account has raised its counter since.
  InvalidSigner: 'stopped',
  BadContractSignature: 'stopped',
  OrderAlreadyFilled: 'done',
  InvalidTime: 'expired',
}

type SqrtPriceReader = (poolId: Hex) => Promise<bigint>
type PriceProver = (poolId: Hex) => Promise<PastPrice>

/** Survives a restart, because the chain does not tell which tokens came from which order. */
interface Progress {
  unitsFilled: number
  /** Raw tokens that a round trip's buy brought in. */
  bought: bigint
  /** Block time. */
  lastTradeAt: number
}

/** An opened job. Only this engine can trade its orders, so what it traded is read from the chain once. */
interface Mission extends Progress {
  id: string
  rule: AgentRule
  /** Of the exit. Once it has sold anything, the mission buys nothing more. */
  exitUnitsFilled: number
  confirmations: Map<Trigger, number>
  /** Block time at which the trigger started to hold, or of the last trade. */
  readySince?: number | undefined
  reverts: number
  retryAt: number
  /** Set when nobody knows whether the last transaction went through. The chain is asked again at this time. */
  reopenAt?: number
  waitingFor?: string
}

/** Units of an order whose trigger holds. */
interface ReadyTrade extends Seat {
  mission: Mission
  isExit: boolean
  isTradable: boolean
}

interface AgentEngineOptions {
  jobs: JobStore
  /** Missing while there is no AI. Missions that need one wait. */
  thinker?: Thinker | undefined
  keys: SealKeys
  poolManager: Address
  /** Enforces price conditions for orders that ask for it. Without one, such orders are refused. */
  priceGate?: Address | undefined
  client: InkClient
  operator: Operator
  treasury: Address
  feeBps: number
}

/** Watches prices and trades signed orders when their trigger holds. */
export class AgentEngine {
  readonly #options: AgentEngineOptions
  readonly #desk: Desk
  readonly #table: BlindTable
  readonly #missions = new Map<string, Mission>()
  readonly #decimals = new Map<Address, number>()
  #now = 0
  /** Asked once per round. Every trade returns what it borrows. */
  #lendable: Promise<bigint> | undefined

  constructor(options: AgentEngineOptions) {
    const { client, operator, treasury, feeBps } = options
    this.#options = options
    this.#desk = { operator: operator.address, treasury, feeBps }
    this.#table = new BlindTable({
      client,
      operator,
      desk: this.#desk,
      isActive: (id) => this.#isActive(id),
      onFill: (id, units, received) => this.#record(this.#missions.get(id)!, units, received),
    })
  }

  /** Checks every active job once. Pools trade side by side, the orders of one pool one after another. */
  async tick(): Promise<void> {
    const { client, jobs, poolManager } = this.#options
    const { timestamp, number } = await client.getBlock()
    this.#now = Number(timestamp)
    this.#lendable = undefined
    const active = jobs.active()
    this.#forgetAllExcept(new Set(active.map((job) => job.id)))

    const prices = new Map<Hex, Promise<bigint>>()
    const sqrtPriceOf: SqrtPriceReader = (poolId) => {
      if (!prices.has(poolId)) prices.set(poolId, readSqrtPrice(client, poolManager, poolId))
      return prices.get(poolId)!
    }

    // The latest block may not have reached every node, and a contract only knows the hashes of blocks before its own.
    const provenBlock = number - 1n
    const proofs = new Map<Hex, Promise<PastPrice>>()
    const prove: PriceProver = (poolId) => {
      if (!proofs.has(poolId)) proofs.set(poolId, provePrice(client, poolManager, poolId, provenBlock))
      return proofs.get(poolId)!
    }

    const checked = await mapLimited(active, PARALLEL_CHECKS, (job) =>
      this.#guard(async () => {
        const trade = await this.#readyTrade(job, sqrtPriceOf)
        return trade && this.#check(await withEvidence(trade, prove), sqrtPriceOf)
      }),
    )
    const ready = checked.filter((trade) => trade !== undefined)
    const pools = Map.groupBy(ready, ({ order }) => poolIdOf(order.poolKey))
    await Promise.all(Array.from(pools, ([poolId, trades]) => this.#tradePool(trades, () => sqrtPriceOf(poolId))))
  }

  async #tradePool(trades: ReadyTrade[], readPrice: () => Promise<bigint>): Promise<void> {
    const queue = trades.toSorted(compareUrgency)
    // An exit is in a hurry, so it goes straight to the pool.
    await this.#guard(() => this.#table.match(queue.filter(({ isExit }) => !isExit), readPrice))
    const isDue = ({ mission }: ReadyTrade) => this.#now - mission.readySince! >= mission.rule.tableSeconds
    const poolTrades = queue.filter((trade) => trade.isTradable && isDue(trade) && this.#isActive(trade.id))
    for (const trade of poolTrades.slice(0, MAX_TRADES_PER_POOL)) await this.#guard(() => this.#tradeWithPool(trade))
  }

  /** Keeps one failing job from blocking the others. */
  async #guard<Result>(step: () => Promise<Result>): Promise<Result | undefined> {
    try {
      return await step()
    } catch (error) {
      // Never log the error itself: viem errors include the order being executed.
      console.error(`Agent step failed and will be retried: ${nameOf(error)}`)
      return undefined
    }
  }

  async #readyTrade(job: Job, sqrtPriceOf: SqrtPriceReader): Promise<ReadyTrade | undefined> {
    const { jobs } = this.#options
    let mission = this.#missions.get(job.id)
    if (!mission || this.#now >= (mission.reopenAt ?? Infinity)) {
      const opened = await this.#open(job)
      if (typeof opened === 'string') {
        jobs.finish(job.id, opened)
        return undefined
      }
      mission = opened
      this.#missions.set(job.id, mission)
    }
    if (this.#now > job.expiresAt || this.#now > mission.rule.order.deadline) {
      jobs.finish(job.id, 'expired')
      return undefined
    }
    if (mission.reopenAt) return undefined
    const trade = await this.#nextTrade(job, mission, sqrtPriceOf)
    mission.readySince = trade && (mission.readySince ?? this.#now)
    return trade
  }

  /** A round trip watches its exit as soon as it holds something. An exit ends the mission, even if the buy is unfinished. */
  async #nextTrade(job: Job, mission: Mission, sqrtPriceOf: SqrtPriceReader): Promise<ReadyTrade | undefined> {
    const { rule, bought, unitsFilled, lastTradeAt } = mission
    const { order, exit, runs, interval } = rule
    const trade = { id: mission.id, mission, isTradable: false }
    if (exit && bought > 0n && (await this.#isTriggered(job, mission, exit.trigger, sqrtPriceOf))) {
      return { ...trade, order: exit.order, signature: exit.signature, isExit: true, units: unitsToSell(exit.order, mission) }
    }
    if (mission.exitUnitsFilled > 0) return undefined
    if (isFilled(mission) || this.#now < lastTradeAt + interval) return undefined
    if (!(await this.#isTriggered(job, mission, rule.trigger, sqrtPriceOf))) return undefined
    const units = runs === 1 ? order.units - unitsFilled : 1
    return { ...trade, order, signature: rule.signature, isExit: false, units }
  }

  /** Finds out whether the pool would take the trade now. */
  async #check(trade: ReadyTrade, sqrtPriceOf: SqrtPriceReader): Promise<ReadyTrade | undefined> {
    const { mission } = trade
    if (this.#now < mission.retryAt) return trade
    const part = await this.#affordablePart(trade)
    const quote = await this.#quote(part)
    if ('failure' in quote) {
      const outcome = FINAL_FAILURES[quote.failure]
      if (outcome && (trade.isExit || mission.bought === 0n)) {
        this.#options.jobs.finish(mission.id, outcome)
        return undefined
      }
      return this.#wait(trade, quote.failure)
    }
    const { order } = part
    const { amountIn } = portionOf(order, part.units)
    const value = order.zeroForOne ? amountIn : ethValueOf(amountIn, await sqrtPriceOf(poolIdOf(order.poolKey)))
    return value < quote.networkFee * MIN_VALUE_PER_NETWORK_FEE ? this.#wait(trade, 'NetworkFeeTooHigh') : { ...trade, isTradable: true }
  }

  /** As much of the trade as the operator can lend for. The rest follows in the next rounds. Repeated runs stay whole. */
  async #affordablePart(trade: ReadyTrade): Promise<ReadyTrade> {
    const { order, units, mission, isExit } = trade
    if (mission.rule.runs > 1 && !isExit) return trade
    const { amountIn, minAmountOut } = portionOf(order, units)
    const lent = order.zeroForOne ? amountIn : minAmountOut
    const lendable = await (this.#lendable ??= this.#options.operator.lendable())
    return lent > lendable ? { ...trade, units: Number((BigInt(units) * lendable) / lent) || units } : trade
  }

  /** What the pool pays at this moment, and what the trade costs. */
  async #quote({ order, signature, units, evidence }: ReadyTrade) {
    const { operator, feeBps } = this.#options
    const fill = { order, signature, units, evidence }
    const { amountIn, minAmountOut } = portionOf(order, units)
    const [, receives] = tokensOf(order)

    const free = await operator.simulate(poolTradeCalls(fill, { relayFee: 0n, minAmountOut }, this.#desk))
    if ('failure' in free) return free
    const relayFee = free.networkFee
    const received = receivedBy(free.logs, receives, order.account)
    const swapped = amountSwapped(amountIn, 0n, feeBps)
    // Buys pay the network fee from their input, sells from their proceeds.
    const expected = order.zeroForOne ? (received * (swapped - relayFee)) / swapped : received - relayFee
    if (expected < minAmountOut) return { failure: 'NetworkFeeAboveLimit' }
    const calls = poolTradeCalls(fill, { relayFee, minAmountOut: lowestWithTolerance(expected) }, this.#desk)
    return { calls, gasLimit: free.gasLimit, networkFee: relayFee }
  }

  async #tradeWithPool(trade: ReadyTrade): Promise<void> {
    const part = await this.#affordablePart(trade)
    const { mission, order, units, isExit } = part
    // Earlier trades in this round may have moved the price.
    const quote = await this.#quote(part)
    if ('failure' in quote) return
    mission.reopenAt = this.#now + UNKNOWN_RESULT_SECONDS
    const result = await this.#options.operator.send(quote.calls, quote.gasLimit, () => this.#isActive(mission.id))
    delete mission.reopenAt

    if (result.status === 'reverted') mission.retryAt = this.#now + RETRY_BACKOFF ** mission.reverts++
    if (result.status !== 'success') return
    if (isExit) {
      mission.exitUnitsFilled += units
      if (isSold(mission)) this.#options.jobs.finish(mission.id, 'done')
      return
    }
    const { readySince } = mission
    await this.#record(mission, units, receivedBy(result.logs, tokensOf(order)[1], order.account))
    // The rest has already had its time at the table.
    if (mission.rule.runs === 1) mission.readySince = readySince
  }

  async #record(mission: Mission, units: number, received: bigint): Promise<void> {
    const { jobs, keys } = this.#options
    Object.assign(mission, {
      unitsFilled: mission.unitsFilled + units,
      bought: mission.rule.exit ? mission.bought + received : 0n,
      lastTradeAt: this.#now,
      readySince: this.#now,
      reverts: 0,
    } satisfies Partial<Mission>)
    if (isFilled(mission) && !mission.rule.exit) return jobs.finish(mission.id, 'done')
    const { unitsFilled, bought, lastTradeAt } = mission
    const progress = JSON.stringify([unitsFilled, bought.toString(), lastTradeAt])
    jobs.saveProgress(mission.id, await seal(keys.publicKey, new TextEncoder().encode(progress)))
  }

  /** Reads the rule and how far it got. A mission that cannot go on gives its final status instead. */
  async #open(job: Job): Promise<Mission | EndStatus> {
    const rule = await this.#openRule(job)
    if (!rule) return 'invalid'
    const unitsFilled = await this.#unitsFilled(rule.order)
    if (!rule.exit && isFilled({ rule, unitsFilled })) return 'done'
    const noted = await this.#openProgress(job)
    // The engine may have stopped between a trade and its note. The signed minimum has arrived in any case.
    const missed = unitsFilled - noted.unitsFilled
    const mission: Mission = {
      id: job.id,
      rule,
      unitsFilled,
      exitUnitsFilled: rule.exit ? await this.#unitsFilled(rule.exit.order) : 0,
      bought: noted.bought + (rule.exit ? portionOf(rule.order, missed).minAmountOut : 0n),
      lastTradeAt: missed > 0 ? this.#now : noted.lastTradeAt,
      confirmations: new Map(),
      reverts: 0,
      retryAt: 0,
    }
    return isSold(mission) ? 'done' : mission
  }

  async #unitsFilled(order: AgentOrder): Promise<number> {
    const { filled } = await readSettlement(this.#options.client, hashSwap(toSwap(order, this.#desk.operator)))
    return Number((filled.numerator * BigInt(order.units)) / filled.denominator)
  }

  async #openRule(job: Job): Promise<AgentRule | undefined> {
    let rule: AgentRule
    try {
      rule = parseRule(await openSealed(this.#options.keys, job.sealedRule))
    } catch {
      return undefined
    }
    if (rule.trigger.kind === 'judgment' && !job.thinks) return undefined
    const orders = rule.exit ? [rule, rule.exit] : [rule]
    if (!orders.every(({ order }) => this.#knowsGate(order))) return undefined
    const areSigned = await Promise.all(orders.map((order) => this.#isSignedByAccount(order)))
    return areSigned.every(Boolean) ? rule : undefined
  }

  /** Behind another contract, an order could trade without the engine or make it pay for nothing. */
  #knowsGate({ gate }: AgentOrder): boolean {
    const { priceGate } = this.#options
    return !gate || (priceGate !== undefined && isAddressEqual(gate.address, priceGate))
  }

  async #openProgress({ sealedProgress }: Job): Promise<Progress> {
    if (!sealedProgress) return { unitsFilled: 0, bought: 0n, lastTradeAt: 0 }
    const noted = new TextDecoder().decode(await openSealed(this.#options.keys, sealedProgress))
    const [unitsFilled, bought, lastTradeAt] = JSON.parse(noted) as [number, string, number]
    return { unitsFilled, bought: BigInt(bought), lastTradeAt }
  }

  /**
   * Checked here, without the chain, so forged orders cost nothing. This leaves out contract wallets on purpose:
   * they could approve an order while it is checked and refuse it once the operator has paid for the transaction.
   */
  async #isSignedByAccount({ order, signature }: SignedOrder): Promise<boolean> {
    if (size(signature) !== SIGNATURE_BYTES) return false
    const typedData = swapTypedData(toSwap(order, this.#desk.operator))
    const signer = await recoverTypedDataAddress({ ...typedData, signature }).catch(() => undefined)
    return signer?.toLowerCase() === order.account.toLowerCase()
  }

  async #isTriggered(job: Job, mission: Mission, trigger: Trigger, sqrtPriceOf: SqrtPriceReader): Promise<boolean> {
    if (trigger.kind === 'schedule') return true
    const { rule, confirmations } = mission
    const { poolKey } = rule.order
    const tokenDecimals = await this.#decimalsOf(poolKey.currency1)
    const price = priceInEth(await sqrtPriceOf(poolIdOf(poolKey)), tokenDecimals)
    if (trigger.kind === 'judgment') {
      const moment = { now: this.#now, price, tokenDecimals, runsDone: runsDoneOf(mission) }
      return (await this.#options.thinker?.wantsTrade(job, rule, moment)) ?? false
    }
    const count = isPriceReached(trigger, price) ? (confirmations.get(trigger) ?? 0) + 1 : 0
    confirmations.set(trigger, count)
    return count >= REQUIRED_CONFIRMATIONS
  }

  async #decimalsOf(token: Address): Promise<number> {
    let decimals = this.#decimals.get(token)
    if (decimals === undefined) {
      decimals = await this.#options.client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' })
      this.#decimals.set(token, decimals)
    }
    return decimals
  }

  #isActive(id: string): boolean {
    return this.#options.jobs.status(id) === 'active'
  }

  /** Logs each new reason once. The job is left out so logs cannot be matched to a user. */
  #wait(trade: ReadyTrade, reason: string): ReadyTrade {
    const { mission } = trade
    if (mission.waitingFor !== reason) console.warn(`An agent order is waiting: ${reason}`)
    mission.waitingFor = reason
    return trade
  }

  /** Drops decrypted rules of jobs that ended, including those stopped through the API. */
  #forgetAllExcept(activeIds: ReadonlySet<string>): void {
    this.#table.forgetAllExcept(activeIds)
    this.#options.thinker?.forgetAllExcept(activeIds)
    for (const id of this.#missions.keys()) if (!activeIds.has(id)) this.#missions.delete(id)
  }
}

async function withEvidence(trade: ReadyTrade, prove: PriceProver): Promise<ReadyTrade> {
  const { gate, poolKey } = trade.order
  if (!gate) return trade
  const poolId = poolIdOf(poolKey)
  return { ...trade, evidence: encodeEvidence(gate, poolId, await prove(poolId)) }
}

/** Price triggers come first, because their price may not last. Within each kind, whoever waited longest. */
function compareUrgency(a: ReadyTrade, b: ReadyTrade): number {
  const isScheduled = ({ mission, isExit }: ReadyTrade) => Number(!isExit && mission.rule.trigger.kind === 'schedule')
  return isScheduled(a) - isScheduled(b) || a.mission.readySince! - b.mission.readySince!
}

function isFilled({ rule, unitsFilled }: Pick<Mission, 'rule' | 'unitsFilled'>): boolean {
  const { order, runs } = rule
  const unitsLeft = order.units - unitsFilled
  return runs === 1 ? unitsLeft * 100 < order.units * NEGLIGIBLE_PERCENT : unitsLeft === 0
}

/** What the exit still has to sell. More would be tokens that the account got elsewhere. */
function unitsToSell(exit: AgentOrder, { bought, exitUnitsFilled }: Mission): number {
  return Math.min(Number(bought / portionOf(exit, 1).amountIn), exit.units) - exitUnitsFilled
}

function isSold(mission: Mission): boolean {
  const { rule, exitUnitsFilled } = mission
  return rule.exit !== undefined && exitUnitsFilled > 0 && unitsToSell(rule.exit.order, mission) * 100 <= exitUnitsFilled * NEGLIGIBLE_PERCENT
}

const runsDoneOf = ({ rule, unitsFilled }: Mission): number => Math.floor((unitsFilled * rule.runs) / rule.order.units)

function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown error'
}
