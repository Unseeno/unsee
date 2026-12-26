import { DatabaseSync } from 'node:sqlite'

const SQLITE_BUSY = 5
const BUSY_TIMEOUT_MS = 5000
const PURGE_TIMEOUT_MS = 50

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS sessions (
    bearer_hash TEXT PRIMARY KEY,
    balance INTEGER NOT NULL CHECK (balance >= 0)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS chat_holds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bearer_hash TEXT NOT NULL REFERENCES sessions (bearer_hash),
    amount INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS spent_credits (
    message_hash TEXT PRIMARY KEY
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS price_samples (
    pool_id TEXT NOT NULL,
    time INTEGER NOT NULL,
    watched_since INTEGER NOT NULL,
    sqrt_price TEXT NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS daily_claims (
    account TEXT NOT NULL,
    day INTEGER NOT NULL,
    order_id TEXT NOT NULL,
    PRIMARY KEY (account, day)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS agent_jobs (
    id TEXT PRIMARY KEY,
    sealed_rule TEXT,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    thinks INTEGER NOT NULL DEFAULT 0,
    memory TEXT,
    progress TEXT
  ) STRICT;

  CREATE TABLE IF NOT EXISTS agent_diary (
    job_id TEXT NOT NULL REFERENCES agent_jobs (id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    ciphertext TEXT NOT NULL,
    PRIMARY KEY (job_id, sequence)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE IF NOT EXISTS otc_deals (
    id TEXT PRIMARY KEY,
    ciphertext TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS otc_messages (
    deal_id TEXT NOT NULL REFERENCES otc_deals (id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL,
    ciphertext TEXT NOT NULL,
    PRIMARY KEY (deal_id, sequence)
  ) STRICT, WITHOUT ROWID;

`

export function openDatabase(path: string): DatabaseSync {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;`)
  enableWriteAheadLog(db)
  transaction(db, () => db.exec(SCHEMA))
  return db
}

/** SQLite does not apply the busy timeout to this switch, and the API and the engine may both be making it. */
function enableWriteAheadLog(db: DatabaseSync): void {
  const giveUpAt = Date.now() + BUSY_TIMEOUT_MS
  while (true) {
    try {
      db.exec('PRAGMA journal_mode = WAL')
      return
    } catch (error) {
      if ((error as { errcode?: number }).errcode !== SQLITE_BUSY || Date.now() > giveUpAt) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
}

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * Overwrites deleted data in the main file and empties the write-ahead log, which still holds a copy.
 * Returns false when the other process was using the log. The API repeats this every minute.
 */
export function purgeDeleted(db: DatabaseSync): boolean {
  db.exec(`PRAGMA busy_timeout = ${PURGE_TIMEOUT_MS}`)
  try {
    return db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()!.busy === 0
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
  }
}
