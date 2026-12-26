import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'
import { purgeDeleted } from '../db.ts'
import { AppError } from '../errors.ts'

export type JobStatus = 'active' | 'done' | 'stopped' | 'expired' | 'invalid'

export interface Job {
  id: string
  sealedRule: Hex
  /** Unix seconds. */
  expiresAt: number
  /** Paid for an AI that decides when to trade. */
  thinks: boolean
  /** What the engine noted about trades so far, sealed to itself. */
  sealedProgress: Hex | null
}

/** Queue between the API and the engine. Rules are sealed to the engine, so the API cannot read them. */
export class JobStore {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** The random id is the only way to look up or stop a job. */
  add(sealedRule: Hex, expiresAt: number, thinks = false): string {
    const id = randomBytes(16).toString('base64url')
    this.#db
      .prepare('INSERT INTO agent_jobs (id, sealed_rule, expires_at, thinks) VALUES (?, ?, ?, ?)')
      .run(id, sealedRule, expiresAt, Number(thinks))
    return id
  }

  active(): Job[] {
    return this.#db
      .prepare(`SELECT id, sealed_rule AS sealedRule, expires_at AS expiresAt, thinks, progress AS sealedProgress FROM agent_jobs WHERE status = 'active'`)
      .all()
      .map((job) => ({ ...job, thinks: job.thinks === 1 })) as Job[]
  }

  saveProgress(id: string, sealedProgress: Hex): void {
    this.#db.prepare(`UPDATE agent_jobs SET progress = ? WHERE id = ? AND status = 'active'`).run(sealedProgress, id)
  }

  status(id: string): JobStatus {
    const row = this.#db.prepare('SELECT status FROM agent_jobs WHERE id = ?').get(id)
    if (!row) throw new AppError(404, 'UNKNOWN_JOB', 'Unknown agent job')
    return row.status as JobStatus
  }

  stop(id: string): void {
    this.status(id)
    this.finish(id, 'stopped')
  }

  /** Ends an active job and erases everything it knew. Jobs that already ended keep their first status. */
  finish(id: string, status: Exclude<JobStatus, 'active'>): void {
    this.#db
      .prepare(`UPDATE agent_jobs SET status = ?, sealed_rule = NULL, memory = NULL, progress = NULL WHERE id = ? AND status = 'active'`)
      .run(status, id)
    purgeDeleted(this.#db)
  }

  /** Forgets jobs that ended. The engine ends the active ones itself. */
  deleteExpired(): void {
    this.#db.prepare(`DELETE FROM agent_jobs WHERE status <> 'active' AND expires_at < ?`).run(Math.floor(Date.now() / 1000))
  }
}
