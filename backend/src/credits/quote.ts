import { concatHex, encodeFunctionData, erc20Abi, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem'
import type { Call } from '../chain/router.ts'

/** An offer of credits. The server does not remember it, so its seal shows later that the server made it. */
export interface Quote {
  /** The zero address stands for ETH. */
  payToken: Address
  amount: bigint
  treasury: Address
  orderId: Hex
  /** Unix seconds. */
  deadline: number
  seal: Hex
}

/** The transfer that pays a quote. Its data ends with the order id, which ties the payment to the credits it buys. */
export function paymentCall({ payToken, amount, treasury, orderId }: Quote): Call {
  if (isAddressEqual(payToken, zeroAddress)) return { target: treasury, value: amount, data: orderId }
  const transfer = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [treasury, amount] })
  return { target: payToken, value: 0n, data: concatHex([transfer, orderId]) }
}
