import assert from 'node:assert/strict'
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, test } from 'node:test'
import { JobStore } from '../src/agent/jobs.ts'
import { openDatabase, purgeDeleted } from '../src/db.ts'
import { DealStore } from '../src/otc/deals.ts'
import { createWorkspace } from './support/workspace.ts'

const SECRET = `0x${'deadbeef'.repeat(64)}` as const

let directory: string
let db: DatabaseSync

beforeEach(() => {
  directory = createWorkspace('erasure')
  db = openDatabase(join(directory, 'data.db'))
})

afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true })
})

test('a finished agent rule is gone from every database file', () => {
  const jobs = new JobStore(db)
  const id = jobs.add(SECRET, 4_000_000_000)
  assert.ok(isOnDisk(SECRET))
  jobs.finish(id, 'done')
  assert.ok(!isOnDisk(SECRET))
})

test('an expired deal and its messages are gone from every database file', () => {
  let now = 1_000
  const deals = new DealStore(db, () => now)
  const id = deals.create(SECRET, 2_000)
  deals.addMessage(id, SECRET)
  now = 3_000
  deals.deleteExpired()
  assert.ok(!isOnDisk(SECRET))
})

test('erasing does not wait for a busy reader, and can be completed later', () => {
  const jobs = new JobStore(db)
  const id = jobs.add(SECRET, 4_000_000_000)
  const reader = openDatabase(join(directory, 'data.db'))
  reader.exec('BEGIN')
  reader.prepare('SELECT * FROM agent_jobs').all()

  const startedAt = performance.now()
  jobs.finish(id, 'done')
  assert.ok(performance.now() - startedAt < 1_000)
  assert.equal(purgeDeleted(db), false)

  reader.exec('COMMIT')
  assert.equal(purgeDeleted(db), true)
  assert.ok(!isOnDisk(SECRET))
  reader.close()
})

test('finished jobs are forgotten after their last day, active ones are left to the engine', () => {
  const jobs = new JobStore(db)
  const [finished, active, recent] = [jobs.add(SECRET, 1_000), jobs.add(SECRET, 1_000), jobs.add(SECRET, 4_000_000_000)]
  jobs.finish(finished!, 'done')
  jobs.finish(recent!, 'done')
  jobs.deleteExpired()
  assert.throws(() => jobs.status(finished!), { code: 'UNKNOWN_JOB' })
  assert.equal(jobs.status(active!), 'active')
  assert.equal(jobs.status(recent!), 'done')
})

function isOnDisk(text: string): boolean {
  return readdirSync(directory).some((file) => readFileSync(join(directory, file)).includes(text))
}
