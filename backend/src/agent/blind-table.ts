import { erc20Abi, isAddressEqual, type Hex } from 'viem'
import type { InkClient } from '../chain/client.ts'
import { FINE_UNITS, portionOf, tokensOf, type AgentOrder } from '../chain/agent-order.ts'
import { ethValueOf, poolIdOf, tokensWorth } from '../chain/pools.ts'
import { mapLimited } from '../concurrency.ts'
import type { Operator } from './operator.ts'
import { feeOn, matchCalls, type Desk, type Fill, type MatchTerms } from './trade-calls.ts'

const PARALLEL_READS = 20
/** Failed attempts per round, so that nobody can fill a round with pairs that never trade. */
const MAX_FAILED_ATTEMPTS = 5
/** Reverted matches after which an order no longer sits at the table. It can still use the pool. */
const MAX_REVERTS = 2
/** The price must have been this close to the last round's, so nobody can bend it for one block to fool a match. */
const MAX_PRICE_CHANGE_PERCENT = 1n
/** A match must be worth this many times what its transaction costs. */
const MIN_VALUE_PER_FEE = 50n

/** An order whose trigger holds. `units` is what it may trade now. */
export interface Seat extends Fill {
  id: string
}

interface Side extends Seat {
  /** Units the account can pay for. */
  available: number
}

interface Match extends MatchTerms {
  buy: Fill
  sell: Fill
}

interface BlindTableOptions {
  client: InkClient
  operator: Operator
  desk: Desk
  isActive: (id: string) => boolean
  /** Runs after every match, for both sides. */
  onFill: (id: string, units: number, received: bigint) => Promise<void>
}

/** Pairs opposite orders at the pool's price, so neither pays for moving the pool. */
export class BlindTable {
  readonly #options: BlindTableOptions
  readonly #reverts = new Map<string, number>()
  readonly #lastPrices = new Map<Hex, bigint>()
  /** What the last match cost the network. Rules out hopeless pairs without asking the chain. */
  #lastNetworkFee = 0n

  constructor(options: BlindTableOptions) {
    this.#options = options
  }

  /** Matches orders of one pool. */
  async match(seats: readonly Seat[], readPrice: () => Promise<bigint>): Promise<void> {
    const seated = seats.filter(({ id, order }) => order.units >= FINE_UNITS && (this.#reverts.get(id) ?? 0) < MAX_REVERTS)
    if (new Set(seated.map(({ order }) => order.zeroForOne)).size < 2) return
    const sqrtPrice = await readPrice()
    if (!this.#isSteady(poolIdOf(seated[0]!.order.poolKey), sqrtPrice)) return

    const sides = await mapLimited(seated, PARALLEL_READS, (seat) => this.#sideOf(seat))
    const sells = sides.filter(({ order }) => !order.zeroForOne)
    let failedAttempts = 0
    for (const buy of sides.filter(({ order }) => order.zeroForOne)) {
      for (const sell of sells) {
        if (failedAttempts === MAX_FAILED_ATTEMPTS) return
        const match = this.#plan(buy, sell, sqrtPrice)
        if (match && !(await this.#tryTrade(buy, sell, sqrtPrice))) failedAttempts++
      }
    }
  }

  forgetAllExcept(activeIds: ReadonlySet<string>): void {
    for (const id of this.#reverts.keys()) if (!activeIds.has(id)) this.#reverts.delete(id)
  }

  #isSteady(poolId: Hex, price: bigint): boolean {
    const last = this.#lastPrices.get(poolId)
    this.#lastPrices.set(poolId, price)
    if (last === undefined) return false
    const change = price > last ? price - last : last - price
    return change * 100n <= last * MAX_PRICE_CHANGE_PERCENT
  }

  /** One failing pair must not keep the others from trading. */
  async #tryTrade(buy: Side, sell: Side, sqrtPrice: bigint): Promise<boolean> {
    try {
      return await this.#trade(buy, sell, sqrtPrice)
    } catch (error) {
      // Never log the error itself: viem errors include the orders.
      console.error(`A match failed: ${error instanceof Error ? error.name : 'unknown error'}`)
      return false
    }
  }

  async #trade(buy: Side, sell: Side, sqrtPrice: bigint): Promise<boolean> {
    const { operator, desk, isActive, onFill } = this.#options
    const encode = ({ buy, sell, ...terms }: Match) => matchCalls(buy, sell, terms, desk)

    const quote = await operator.simulate(encode(this.#plan(buy, sell, sqrtPrice)!))
    if ('failure' in quote) return false
    this.#lastNetworkFee = quote.networkFee
    const match = this.#plan(buy, sell, sqrtPrice)
    if (!match) return false
    const calls = encode(match)
    if ('failure' in (await operator.simulate(calls))) return false

    const { status } = await operator.send(calls, quote.gasLimit, () => isActive(buy.id) && isActive(sell.id))
    if (status === 'reverted') for (const { id } of [buy, sell]) this.#reverts.set(id, (this.#reverts.get(id) ?? 0) + 1)
    if (status !== 'success') return false

    buy.available -= match.buy.units
    sell.available -= match.sell.units
    await onFill(buy.id, match.buy.units, portionOf(sell.order, match.sell.units).amountIn)
    await onFill(sell.id, match.sell.units, match.proceeds)
    return true
  }

  #plan(buy: Side, sell: Side, sqrtPrice: bigint): Match | undefined {
    return planMatch(buy, sell, sqrtPrice, this.#lastNetworkFee, this.#options.desk.feeBps)
  }

  async #sideOf(seat: Seat): Promise<Side> {
    const { order, units } = seat
    const [address] = tokensOf(order)
    const balance = await this.#options.client.readContract({ address, abi: erc20Abi, functionName: 'balanceOf', args: [order.account] })
    const affordable = balance / unitOf(order).amountIn
    return { ...seat, available: affordable < BigInt(units) ? Number(affordable) : units }
  }
}

const unitOf = (order: AgentOrder) => portionOf(order, 1)

/** The largest trade both orders allow, or undefined when they cannot trade with each other. */
function planMatch(buy: Side, sell: Side, sqrtPrice: bigint, networkFee: bigint, feeBps: number): Match | undefined {
  if (isAddressEqual(buy.order.account, sell.order.account)) return undefined
  const [pays, gives] = [unitOf(buy.order).amountIn, unitOf(sell.order).amountIn]

  const payment = BigInt(buy.available) * pays
  const relayFee = (networkFee + 1n) / 2n
  const affordable = payment - feeOn(payment, feeBps) - relayFee
  if (affordable <= 0n) return undefined
  const sellUnits = smaller(tokensWorth(affordable, sqrtPrice) / gives, BigInt(sell.available))
  if (sellUnits === 0n) return undefined

  const tokens = sellUnits * gives
  const value = ethValueOf(tokens, sqrtPrice)
  const costs = feeOn(value, feeBps) + relayFee
  if (value < networkFee * MIN_VALUE_PER_FEE || value <= costs) return undefined
  // Rounded up to a full unit. The treasury gets the rest of it, at most one ten-thousandth of the order.
  const buyUnits = smaller((value + costs + pays - 1n) / pays, BigInt(buy.available))

  const match = {
    buy: { ...buy, units: Number(buyUnits) },
    sell: { ...sell, units: Number(sellUnits) },
    proceeds: value - costs,
    relayFees: 2n * relayFee,
  }
  const isFair = tokens >= portionOf(buy.order, match.buy.units).minAmountOut && match.proceeds >= portionOf(sell.order, match.sell.units).minAmountOut
  return isFair ? match : undefined
}

const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b)
