import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { hexToBytes } from 'viem'
import { transaction } from '../db.ts'
import { AppError } from '../errors.ts'
import type { CreditIssuer } from './issuer.ts'
import type { CreditToken } from './types.ts'

/** Balances are kept in millionths of a US dollar. One credit is one cent. */
export const MICROS_PER_CREDIT = 10_000

/** Prepaid balances behind random bearer strings. Nothing here links to a wallet or a purchase. */
export class SessionStore {
  readonly #db: DatabaseSync
  readonly #issuer: CreditIssuer

  constructor(db: DatabaseSync, issuer: CreditIssuer) {
    this.#db = db
    this.#issuer = issuer
  }

  /**
   * Turns credits into balance on the session named by `bearer`, opening it if needed. The client
   * chooses the name, so a lost reply does not lose the credits.
   */
  redeem(tokens: CreditToken[], bearer: string): void {
    if (!tokens.every((token) => this.#issuer.isValid(token))) {
      throw new AppError(400, 'INVALID_CREDIT', 'A credit has an invalid signature')
    }
    const credits = tokens.reduce((sum, token) => sum + token.denomination, 0)
    transaction(this.#db, () => {
      for (const token of tokens) this.#markSpent(token)
      this.#db.prepare('INSERT OR IGNORE INTO sessions (bearer_hash, balance) VALUES (?, 0)').run(sha256(bearer))
      this.refund(bearer, credits * MICROS_PER_CREDIT)
    })
  }

  balance(bearer: string): number {
    const row = this.#db.prepare('SELECT balance FROM sessions WHERE bearer_hash = ?').get(sha256(bearer))
    if (!row) throw unknownSession()
    return row.balance as number
  }

  spend(bearer: string, micros: number): void {
    const { changes } = this.#db
      .prepare('UPDATE sessions SET balance = balance - ?1 WHERE bearer_hash = ?2 AND balance >= ?1')
      .run(micros, sha256(bearer))
    if (changes === 1) return
    this.balance(bearer)
    throw new AppError(402, 'INSUFFICIENT_CREDITS', 'Not enough credits')
  }

  refund(bearer: string, micros: number): void {
    const { changes } = this.#db
      .prepare('UPDATE sessions SET balance = balance + ? WHERE bearer_hash = ?')
      .run(micros, sha256(bearer))
    if (changes === 0) throw unknownSession()
  }

  /** Takes the most a request can cost, until `settle` is called with what it did cost. */
  hold(bearer: string, micros: number): number {
    return transaction(this.#db, () => {
      this.spend(bearer, micros)
      const { lastInsertRowid } = this.#db
        .prepare('INSERT INTO chat_holds (bearer_hash, amount) VALUES (?, ?)')
        .run(sha256(bearer), micros)
      return Number(lastInsertRowid)
    })
  }

  /** Gives back what a hold did not use. Only the first call for a hold has an effect. */
  settle(holdId: number, cost: number): void {
    transaction(this.#db, () => {
      this.#db
        .prepare(
          `UPDATE sessions SET balance = balance + max(0, hold.amount - ?)
           FROM chat_holds AS hold WHERE hold.id = ? AND hold.bearer_hash = sessions.bearer_hash`,
        )
        .run(cost, holdId)
      this.#db.prepare('DELETE FROM chat_holds WHERE id = ?').run(holdId)
    })
  }

  /** Call once at start: requests from before a crash can no longer be settled. */
  releaseHolds(): void {
    for (const { id } of this.#db.prepare('SELECT id FROM chat_holds').all()) this.settle(id as number, 0)
  }

  #markSpent(token: CreditToken): void {
    const { changes } = this.#db
      .prepare('INSERT OR IGNORE INTO spent_credits (message_hash) VALUES (?)')
      .run(sha256(hexToBytes(token.message)))
    if (changes === 0) throw new AppError(409, 'CREDIT_ALREADY_SPENT', 'A credit was already spent')
  }
}

function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export function sessionRequired(): AppError {
  return new AppError(401, 'UNKNOWN_SESSION', 'A session is required')
}

function unknownSession(): AppError {
  return new AppError(401, 'UNKNOWN_SESSION', 'Unknown session')
}
