import type { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'
import { AppError } from '../errors.ts'

export interface DiaryPage {
  sequence: number
  ciphertext: Hex
}

/**
 * What agents that think remember and write down. Memories are sealed to the engine and erased with the mission.
 * Diaries are sealed to their user and stay until the paid time is over.
 */
export class MindStore {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  recall(jobId: string): Hex | undefined {
    return this.#db.prepare('SELECT memory FROM agent_jobs WHERE id = ?').get(jobId)?.memory as Hex | undefined ?? undefined
  }

  /** Does nothing once the mission has ended. */
  remember(jobId: string, memory: Hex): void {
    this.#db.prepare(`UPDATE agent_jobs SET memory = ? WHERE id = ? AND status = 'active'`).run(memory, jobId)
  }

  /** Does nothing once the mission has ended. */
  write(jobId: string, ciphertext: Hex): void {
    this.#db
      .prepare(
        `INSERT INTO agent_diary (job_id, sequence, ciphertext)
         SELECT id, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM agent_diary WHERE job_id = ?1), ?2
         FROM agent_jobs WHERE id = ?1 AND status = 'active'`,
      )
      .run(jobId, ciphertext)
  }

  diary(jobId: string, after: number): DiaryPage[] {
    if (!this.#db.prepare('SELECT 1 FROM agent_jobs WHERE id = ?').get(jobId)) throw new AppError(404, 'UNKNOWN_JOB', 'Unknown agent job')
    return this.#db
      .prepare('SELECT sequence, ciphertext FROM agent_diary WHERE job_id = ? AND sequence > ? ORDER BY sequence')
      .all(jobId, after)
      .map(({ sequence, ciphertext }) => ({ sequence, ciphertext })) as DiaryPage[]
  }
}
