import { decodeErrorResult, encodeFunctionData, size, slice, type Address, type Hex, type Log } from 'viem'
import { batchAccountAbi, routerErrorsAbi } from '../chain/abis.ts'
import { BATCH_ACCOUNT } from '../chain/addresses.ts'
import type { InkClient, InkWallet } from '../chain/client.ts'
import type { NetworkFee } from '../chain/network-fee.ts'
import type { Call } from '../chain/router.ts'
import { priceGateAbi } from '../chain/price-gate.ts'
import { seaportAbi } from '../chain/seaport.ts'

/** Several times what a trade through a launchpad pool needs. Tokens and hooks can burn any gas they are given. */
export const MAX_TRADE_GAS = 2_000_000n
/** A trade can need more gas than simulated when the pool moves in between. */
const GAS_LIMIT_PERCENT = 130n
/** The network asks for a balance that covers the highest price a transaction accepts, not the one it pays. */
const MAX_GAS_PRICE_RISE = 2n
const RECEIPT_TIMEOUT_MS = 30_000
/** An account with this code acts through the contract that follows it (EIP-7702). */
const delegationTo = (contract: Address) => `0xef0100${contract.slice(2)}`.toLowerCase()

export interface OperatorOptions {
  client: InkClient
  wallet: InkWallet
  networkFee: NetworkFee
}

export type Simulation = { logs: Log[]; gasLimit: bigint; networkFee: bigint } | { failure: string }

export type SendResult = { status: 'success'; logs: Log[] } | { status: 'reverted' | 'outdated' }

/** The wallet that settles orders. It sends each trade as one batch, with a gas limit that hostile tokens cannot use up. */
export class Operator {
  readonly #options: OperatorOptions
  #lastBroadcast: Promise<unknown> = Promise.resolve()

  constructor(options: OperatorOptions) {
    this.#options = options
  }

  get address(): Address {
    return this.#options.wallet.account.address
  }

  /** Lets the wallet run batches. Costs one transaction, the first time only. */
  async prepare(): Promise<void> {
    const { client, wallet } = this.#options
    const { address } = this
    if ((await client.getCode({ address }))?.toLowerCase() === delegationTo(BATCH_ACCOUNT)) return
    const authorization = await wallet.signAuthorization({ contractAddress: BATCH_ACCOUNT, executor: 'self' })
    const hash = await wallet.sendTransaction({ to: address, authorizationList: [authorization] })
    await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS })
  }

  /** Wei it can put into a trade and still pay for the transaction. */
  async lendable(): Promise<bigint> {
    const { client } = this.#options
    const [balance, gasPrice] = await Promise.all([client.getBalance({ address: this.address }), client.getGasPrice()])
    const kept = MAX_TRADE_GAS * gasPrice * MAX_GAS_PRICE_RISE
    return balance > kept ? balance - kept : 0n
  }

  async simulate(calls: Call[]): Promise<Simulation> {
    const { client, networkFee } = this.#options
    const { address } = this
    const needed = calls.reduce((sum, { value }) => sum + value, 0n)
    if (needed > (await this.lendable())) return { failure: 'OperatorFundsTooLow' }

    const data = encodeBatch(calls)
    const [block] = await client.simulateBlocks({ blocks: [{ calls: [{ account: address, to: address, data, gas: MAX_TRADE_GAS }] }] })
    const { status, logs = [], gasUsed, maxUsedGas = gasUsed, data: output } = block!.calls[0]!
    const gasLimit = (maxUsedGas * GAS_LIMIT_PERCENT) / 100n
    if (status !== 'success') return { failure: maxUsedGas >= MAX_TRADE_GAS ? 'GasAboveLimit' : failureOf(output) }
    if (gasLimit > MAX_TRADE_GAS) return { failure: 'GasAboveLimit' }
    return { logs, gasLimit, networkFee: await networkFee(data, gasUsed) }
  }

  /** Simulate right before. `isStillWanted` is asked at the last moment, because users can stop an order at any time. */
  async send(calls: Call[], gasLimit: bigint, isStillWanted: () => boolean): Promise<SendResult> {
    const { client, wallet } = this.#options
    const hash = await this.#broadcast(async () => {
      if (!isStillWanted()) return undefined
      return wallet.sendTransaction({ to: this.address, data: encodeBatch(calls), gas: gasLimit })
    })
    if (!hash) return { status: 'outdated' }
    const { status, logs } = await client.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS })
    return status === 'success' ? { status, logs } : { status }
  }

  /** One at a time, because each transaction reads its nonce from the chain first. */
  #broadcast<Result>(send: () => Promise<Result>): Promise<Result> {
    const result = this.#lastBroadcast.then(send)
    this.#lastBroadcast = result.catch(() => {})
    return result
  }
}

function encodeBatch(calls: Call[]): Hex {
  return encodeFunctionData({ abi: batchAccountAbi, functionName: 'executeBatch', args: [calls] })
}

/** The name of the innermost error, without its arguments: those can tell orders apart. */
function failureOf(data: Hex): string {
  if (size(data) < 4) return 'UnknownError'
  try {
    const { errorName, args } = decodeErrorResult({ abi: [...batchAccountAbi, ...routerErrorsAbi, ...seaportAbi, ...priceGateAbi], data })
    return errorName === 'ExecuteError' || errorName === 'ExecutionFailed' ? failureOf(args[1]) : errorName
  } catch {
    return slice(data, 0, 4)
  }
}
