import { createHmac, timingSafeEqual } from 'node:crypto'
import { hexToBytes, isAddressEqual, TransactionNotFoundError, TransactionReceiptNotFoundError, zeroAddress, type Address, type Hex } from 'viem'
import { receivedBy } from '../chain/token-receipts.ts'
import type { InkClient } from '../chain/client.ts'
import { AppError } from '../errors.ts'
import type { CreditIssuer } from './issuer.ts'
import { orderIdOf } from './order-id.ts'
import { paymentCall, type Quote } from './quote.ts'
import { MICROS_PER_CREDIT } from './sessions.ts'
import type { BlindedCredit } from './types.ts'

const QUOTE_LIFETIME_SECONDS = 1_800

export interface PaymentClaim {
  quote: Quote
  /** The transaction that paid. */
  hash: Hex
  blinded: BlindedCredit[]
}

/** Amount of `asset` worth `micros` millionths of a dollar, or undefined if the asset is not accepted. */
type PriceOf = (asset: Address, micros: number) => Promise<bigint | undefined>

interface CreditPaymentsOptions {
  issuer: CreditIssuer
  /** Seals quotes. */
  quoteKey: Hex
  treasury: Address
  client: InkClient
  /** Blocks to wait after a payment, so a reorganised chain cannot take it back. */
  confirmations: bigint
  priceOf: PriceOf
}

/** Sells blinded credits for plain transfers to the treasury. The payment itself is the record, so no order is stored. */
export class CreditPayments {
  readonly #options: CreditPaymentsOptions

  constructor(options: CreditPaymentsOptions) {
    this.#options = options
  }

  async quote(payToken: Address, blinded: BlindedCredit[]): Promise<Quote> {
    const { treasury, client, priceOf } = this.#options
    const amount = await priceOf(payToken, microsOf(blinded))
    if (amount === undefined) throw new AppError(400, 'UNSUPPORTED_ASSET', 'This asset is not accepted')
    const { timestamp } = await client.getBlock()
    const offer = { payToken, amount, treasury, orderId: orderIdOf(blinded), deadline: Number(timestamp) + QUOTE_LIFETIME_SECONDS }
    return { ...offer, seal: this.#sealOf(offer) }
  }

  /** Safe to repeat: signing the same blinded credits always gives the same signatures. */
  async claim({ quote, hash, blinded }: PaymentClaim): Promise<Hex[]> {
    const { issuer, priceOf } = this.#options
    if (!this.#isOurs(quote) || quote.orderId !== orderIdOf(blinded)) throw new AppError(400, 'INVALID_QUOTE', 'This offer does not belong to these credits')
    const paidAt = await this.#paidAt(quote, hash)
    if (paidAt > quote.deadline) {
      // Whoever paid late still gets the credits, unless they have become more expensive.
      const amount = await priceOf(quote.payToken, microsOf(blinded))
      if (amount === undefined || amount > quote.amount) throw new AppError(410, 'PAID_TOO_LATE', 'This payment came after the price had expired. Contact us to get it back.')
    }
    return blinded.map((credit) => issuer.signBlinded(credit))
  }

  /** Unix seconds of the block with the payment. */
  async #paidAt(quote: Quote, hash: Hex): Promise<number> {
    const { client, confirmations } = this.#options
    const [transaction, receipt, latestBlock] = await Promise.all([
      client.getTransaction({ hash }),
      client.getTransactionReceipt({ hash }),
      client.getBlockNumber({ cacheTime: 0 }),
    ]).catch((error: unknown) => {
      if (error instanceof TransactionNotFoundError || error instanceof TransactionReceiptNotFoundError) throw notPaid()
      throw error
    })
    if (latestBlock < receipt.blockNumber + confirmations) throw notPaid()

    const { target, value, data } = paymentCall(quote)
    const isTransfer = transaction.to !== null && isAddressEqual(transaction.to, target) && transaction.input === data && transaction.value === value
    const isEth = isAddressEqual(quote.payToken, zeroAddress)
    const hasArrived = isEth || receivedBy(receipt.logs, quote.payToken, quote.treasury) >= quote.amount
    if (receipt.status !== 'success' || !isTransfer || !hasArrived) throw new AppError(402, 'WRONG_PAYMENT', 'This transaction does not pay for these credits')
    return Number((await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp)
  }

  #sealOf({ payToken, amount, treasury, orderId, deadline }: Omit<Quote, 'seal'>): Hex {
    const message = [payToken.toLowerCase(), amount, treasury.toLowerCase(), orderId, deadline].join()
    return `0x${createHmac('sha256', hexToBytes(this.#options.quoteKey)).update(message).digest('hex')}`
  }

  #isOurs({ seal, ...offer }: Quote): boolean {
    const [given, expected] = [hexToBytes(seal), hexToBytes(this.#sealOf(offer))]
    return given.length === expected.length && timingSafeEqual(given, expected)
  }
}

const microsOf = (blinded: BlindedCredit[]): number => blinded.reduce((sum, { denomination }) => sum + denomination, 0) * MICROS_PER_CREDIT

const notPaid = () => new AppError(402, 'ORDER_NOT_PAID', 'This payment has not arrived or is not confirmed yet')
