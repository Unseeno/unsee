import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { size, type Hex } from 'viem'
import { purgeDeleted, transaction } from '../db.ts'
import { AppError } from '../errors.ts'

const MAX_BYTES = 2_048
const MAX_ACTIVE_DEALS = 2_000
const MAX_MESSAGES = 200
const MAX_LIFETIME_SECONDS = 30 * 86_400

export interface EncryptedMessage {
  sequence: number
  ciphertext: Hex
}

/** Keeps encrypted deals and their negotiation until they expire. The server has no key to read them. */
export class DealStore {
  readonly #db: DatabaseSync
  readonly #now: () => number

  constructor(db: DatabaseSync, now = () => Math.floor(Date.now() / 1000)) {
    this.#db = db
    this.#now = now
  }

  /** `expiresAt` is in Unix seconds. */
  create(ciphertext: Hex, expiresAt: number): string {
    assertSize(ciphertext)
    const now = this.#now()
    if (expiresAt <= now || expiresAt > now + MAX_LIFETIME_SECONDS) {
      throw new AppError(400, 'INVALID_EXPIRY', 'A deal can last up to 30 days')
    }
    const active = this.#db.prepare('SELECT count(*) AS count FROM otc_deals WHERE expires_at >= ?').get(now)
    if ((active!.count as number) >= MAX_ACTIVE_DEALS) {
      throw new AppError(503, 'TOO_MANY_DEALS', 'No room for new deals right now. Try again later')
    }
    const id = randomBytes(16).toString('base64url')
    this.#db.prepare('INSERT INTO otc_deals (id, ciphertext, expires_at) VALUES (?, ?, ?)').run(id, ciphertext, expiresAt)
    return id
  }

  read(id: string): Hex {
    const row = this.#db.prepare('SELECT ciphertext FROM otc_deals WHERE id = ? AND expires_at >= ?').get(id, this.#now())
    if (!row) throw new AppError(404, 'UNKNOWN_DEAL', 'This deal does not exist or has expired')
    return row.ciphertext as Hex
  }

  addMessage(id: string, ciphertext: Hex): void {
    assertSize(ciphertext)
    transaction(this.#db, () => {
      this.read(id)
      const row = this.#db.prepare('SELECT count(*) AS count FROM otc_messages WHERE deal_id = ?').get(id)
      const count = row!.count as number
      if (count >= MAX_MESSAGES) throw new AppError(409, 'TOO_MANY_MESSAGES', 'This negotiation is full')
      this.#db.prepare('INSERT INTO otc_messages (deal_id, sequence, ciphertext) VALUES (?, ?, ?)').run(id, count + 1, ciphertext)
    })
  }

  messages(id: string, afterSequence: number): EncryptedMessage[] {
    this.read(id)
    return this.#db
      .prepare('SELECT sequence, ciphertext FROM otc_messages WHERE deal_id = ? AND sequence > ? ORDER BY sequence')
      .all(id, afterSequence) as unknown as EncryptedMessage[]
  }

  deleteExpired(): void {
    this.#db.prepare('DELETE FROM otc_deals WHERE expires_at < ?').run(this.#now())
    purgeDeleted(this.#db)
  }
}

function assertSize(ciphertext: Hex): void {
  if (size(ciphertext) > MAX_BYTES) throw new AppError(413, 'TOO_LARGE', 'Encrypted data is too large')
}
