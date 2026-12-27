import { encodeFunctionData, erc20Abi, zeroAddress, type Address, type Hex } from 'viem'
import { SEAPORT, UNIVERSAL_ROUTER, WETH } from '../chain/addresses.ts'
import { wethAbi } from '../chain/abis.ts'
import { portionOf, toSwap, type SignedOrder } from '../chain/agent-order.ts'
import { routerCall, sendShareStep, sendStep, swapStep, sweepAsWethStep, sweepStep, type Call } from '../chain/router.ts'
import { encodeSettlement } from '../chain/seaport.ts'

const BPS = 10_000n

/** The wallets a trade involves besides the user's. */
export interface Desk {
  operator: Address
  treasury: Address
  feeBps: number
}

/** A number of units of a signed order. */
export interface Fill extends SignedOrder {
  units: number
  /** Proves to the order's gate that its price was reached. */
  evidence?: Hex | undefined
}

export interface PoolTerms {
  /** Repays the operator for the network fee. */
  relayFee: bigint
  /** The least the user may get, after fees. Never below what they signed. */
  minAmountOut: bigint
}

/**
 * Trades with the pool in one batch: either all of it happens or nothing. The operator lends the ETH that is needed
 * before the user's side arrives, and has it back when the batch ends.
 */
export function poolTradeCalls(fill: Fill, terms: PoolTerms, desk: Desk): Call[] {
  return fill.order.zeroForOne ? buyCalls(fill, terms, desk) : sellCalls(fill, terms, desk)
}

/** What a buy sends into the pool. */
export function amountSwapped(amountIn: bigint, relayFee: bigint, feeBps: number): bigint {
  return amountIn - feeOn(amountIn, feeBps) - relayFee
}

function buyCalls(fill: Fill, { relayFee, minAmountOut }: PoolTerms, desk: Desk): Call[] {
  const { order, units } = fill
  const token = order.poolKey.currency1
  const portion = portionOf(order, units)
  const swapped = amountSwapped(portion.amountIn, relayFee, desk.feeBps)
  return [
    routerCall(
      [
        swapStep(order.poolKey, true, swapped, larger(minAmountOut, portion.minAmountOut)),
        sendStep(token, desk.operator, portion.minAmountOut),
        sweepStep(token, order.account),
      ],
      order.deadline,
      swapped,
    ),
    approveCall(token, portion.minAmountOut),
    settleCall(fill, desk.operator, desk.operator),
    unwrapCall(portion.amountIn),
    payCall(desk.treasury, feeOn(portion.amountIn, desk.feeBps)),
  ]
}

function sellCalls(fill: Fill, { relayFee, minAmountOut }: PoolTerms, desk: Desk): Call[] {
  const { order, units } = fill
  const portion = portionOf(order, units)
  const proceeds = larger(minAmountOut, portion.minAmountOut) + relayFee
  const minSwapOutput = (proceeds * BPS) / (BPS - BigInt(desk.feeBps)) + 1n
  return [
    wrapCall(portion.minAmountOut),
    approveCall(WETH, portion.minAmountOut),
    settleCall(fill, desk.operator, UNIVERSAL_ROUTER),
    routerCall(
      [
        swapStep(order.poolKey, false, portion.amountIn, minSwapOutput),
        sendShareStep(zeroAddress, desk.treasury, desk.feeBps),
        sendStep(zeroAddress, desk.operator, portion.minAmountOut + relayFee),
        sweepAsWethStep(order.account),
      ],
      order.deadline,
    ),
  ]
}

export interface MatchTerms {
  /** Wei the seller receives. */
  proceeds: bigint
  /** Wei for the network, taken out of the buyer's payment like the fee. */
  relayFees: bigint
}

/** Hands the seller's tokens to the buyer and the buyer's WETH to the seller. No pool is involved. */
export function matchCalls(buy: Fill, sell: Fill, { proceeds, relayFees }: MatchTerms, desk: Desk): Call[] {
  const token = buy.order.poolKey.currency1
  const bought = portionOf(buy.order, buy.units)
  const sold = portionOf(sell.order, sell.units)
  return [
    wrapCall(sold.minAmountOut),
    approveCall(WETH, sold.minAmountOut),
    settleCall(sell, desk.operator, desk.operator),
    approveCall(token, bought.minAmountOut),
    settleCall(buy, desk.operator, desk.operator),
    transferCall(token, buy.order.account, sold.amountIn - bought.minAmountOut),
    transferCall(WETH, sell.order.account, proceeds - sold.minAmountOut),
    transferCall(WETH, desk.treasury, bought.amountIn - proceeds - relayFees),
    unwrapCall(sold.minAmountOut + relayFees),
  ]
}

export const feeOn = (amount: bigint, feeBps: number): bigint => (amount * BigInt(feeBps)) / BPS

const larger = (a: bigint, b: bigint): bigint => (a > b ? a : b)

function settleCall({ order, units, signature, evidence }: Fill, operator: Address, recipient: Address): Call {
  const fraction = { numerator: BigInt(units), denominator: BigInt(order.units) }
  return { target: SEAPORT, value: 0n, data: encodeSettlement(toSwap(order, operator), signature, recipient, fraction, evidence) }
}

const payCall = (target: Address, value: bigint): Call => ({ target, value, data: '0x' })
const wrapCall = (value: bigint): Call => ({ target: WETH, value, data: encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }) })
const unwrapCall = (amount: bigint): Call => ({
  target: WETH,
  value: 0n,
  data: encodeFunctionData({ abi: wethAbi, functionName: 'withdraw', args: [amount] }),
})
const approveCall = (token: Address, amount: bigint): Call => ({
  target: token,
  value: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SEAPORT, amount] }),
})
const transferCall = (token: Address, to: Address, amount: bigint): Call => ({
  target: token,
  value: 0n,
  data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }),
})
