import type { DatabaseSync } from 'node:sqlite'
import { BaseError, ContractFunctionZeroDataError, erc20Abi, type Address, type Hex } from 'viem'
import { firstBlockAt } from '../chain/block-at.ts'
import type { InkClient } from '../chain/client.ts'
import { AppError } from '../errors.ts'
import { dailyClaimTypedData } from './daily-claim.ts'
import type { CreditIssuer } from './issuer.ts'
import { orderIdOf } from './order-id.ts'
import type { BlindedCredit } from './types.ts'

const SECONDS_PER_DAY = 86_400

interface HolderRewardsOptions {
  db: DatabaseSync
  issuer: CreditIssuer
  /** The project token. */
  token: Address
  client: InkClient
  /** Credits per UTC day for the whole supply. Holders get their share of it. */
  dailyCredits: number
}

interface ClaimRequest {
  account: Address
  day: number
  blinded: BlindedCredit[]
  signature: Hex
}

/**
 * Gives holders daily credits for tokens that never leave their wallet. What counts is the least they held at the start
 * of yesterday, at the start of today and now, so tokens that are passed around earn nothing for the next wallet that day.
 */
export class HolderRewards {
  readonly #options: HolderRewardsOptions
  readonly #firstBlocks = new Map<number, bigint>()

  constructor(options: HolderRewardsOptions) {
    this.#options = options
  }

  async currentDay(): Promise<number> {
    const { timestamp } = await this.#options.client.getBlock()
    return Math.floor(Number(timestamp) / SECONDS_PER_DAY)
  }

  /** Today, and what the account can still claim. */
  async status(account: Address): Promise<{ day: number; allowance: number }> {
    const day = await this.currentDay()
    return { day, allowance: this.#hasClaimed(account, day) ? 0 : await this.#shareOn(day, account) }
  }

  /** Repeating a claim returns the same signatures, so a lost response costs nothing. */
  async claim({ account, day, blinded, signature }: ClaimRequest): Promise<Hex[]> {
    const { client, token, issuer } = this.#options
    if (day !== (await this.currentDay())) throw new AppError(410, 'WRONG_DAY', 'This claim is for another day')
    const isSigned = await client.verifyTypedData({ ...dailyClaimTypedData({ token, day, blinded }), address: account, signature })
    if (!isSigned) throw new AppError(401, 'INVALID_SIGNATURE', 'The claim was not signed by this account')

    const credits = blinded.reduce((sum, { denomination }) => sum + denomination, 0)
    if (credits > (await this.#shareOn(day, account))) throw new AppError(403, 'ABOVE_ALLOWANCE', 'The claim exceeds the daily allowance')
    const signatures = blinded.map((credit) => issuer.signBlinded(credit))
    this.#recordClaim(account, day, orderIdOf(blinded))
    return signatures
  }

  #hasClaimed(account: Address, day: number): boolean {
    return this.#options.db.prepare('SELECT 1 FROM daily_claims WHERE account = ? AND day = ?').get(account.toLowerCase(), day) !== undefined
  }

  #recordClaim(account: Address, day: number, orderId: Hex): void {
    const row = this.#options.db
      .prepare(
        `INSERT INTO daily_claims (account, day, order_id) VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET order_id = order_id RETURNING order_id`,
      )
      .get(account.toLowerCase(), day, orderId)
    if (row?.order_id !== orderId) throw new AppError(409, 'ALREADY_CLAIMED', 'Credits were already claimed today')
  }

  async #shareOn(day: number, account: Address): Promise<number> {
    const { client, token, dailyCredits } = this.#options
    const contract = { address: token, abi: erc20Abi } as const
    const [yesterday, today] = await Promise.all([this.#firstBlockOf(day - 1), this.#firstBlockOf(day)])
    const balanceAt = (blockNumber?: bigint) => client.readContract({ ...contract, functionName: 'balanceOf', args: [account], blockNumber })
    try {
      const [supply, ...balances] = await Promise.all([
        client.readContract({ ...contract, functionName: 'totalSupply' }),
        balanceAt(yesterday),
        balanceAt(today),
        balanceAt(),
      ])
      const held = balances.reduce((least, balance) => (balance < least ? balance : least))
      return supply === 0n ? 0 : Number((BigInt(dailyCredits) * held) / supply)
    } catch (error) {
      if (isMissingContract(error)) return 0
      throw error
    }
  }

  async #firstBlockOf(day: number): Promise<bigint> {
    let block = this.#firstBlocks.get(day)
    if (block === undefined) {
      block = await firstBlockAt(this.#options.client, BigInt(day * SECONDS_PER_DAY))
      this.#firstBlocks.set(day, block)
      this.#firstBlocks.delete(day - 2)
    }
    return block
  }
}

/** True when the token did not exist yet at one of the blocks. */
function isMissingContract(error: unknown): boolean {
  return error instanceof BaseError && error.walk((cause) => cause instanceof ContractFunctionZeroDataError) !== null
}
