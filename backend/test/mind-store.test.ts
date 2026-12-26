import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { JobStore } from '../src/agent/jobs.ts'
import { MindStore } from '../src/agent/mind-store.ts'
import { openDatabase } from '../src/db.ts'

let jobs: JobStore
let minds: MindStore

beforeEach(() => {
  const db = openDatabase(':memory:')
  jobs = new JobStore(db)
  minds = new MindStore(db)
})

const FAR = 4_000_000_000

test('remembers the latest memory of a job', () => {
  const id = jobs.add('0xaa', FAR, true)
  assert.equal(minds.recall(id), undefined)
  minds.remember(id, '0x01')
  minds.remember(id, '0x02')
  assert.equal(minds.recall(id), '0x02')
})

test('the diary stays readable after the mission, the memory does not', () => {
  const id = jobs.add('0xaa', FAR, true)
  minds.remember(id, '0x01')
  minds.write(id, '0x0a')
  minds.write(id, '0x0b')
  jobs.finish(id, 'done')
  assert.equal(minds.recall(id), undefined)
  assert.deepEqual(minds.diary(id, 0), [{ sequence: 1, ciphertext: '0x0a' }, { sequence: 2, ciphertext: '0x0b' }])
  assert.deepEqual(minds.diary(id, 1), [{ sequence: 2, ciphertext: '0x0b' }])
})

test('a thought that ends after the mission leaves nothing behind', () => {
  const id = jobs.add('0xaa', FAR, true)
  jobs.stop(id)
  minds.remember(id, '0x01')
  minds.write(id, '0x0a')
  assert.equal(minds.recall(id), undefined)
  assert.deepEqual(minds.diary(id, 0), [])
})

test('the diary goes when the job goes', () => {
  const id = jobs.add('0xaa', 1, true)
  minds.write(id, '0x0a')
  jobs.finish(id, 'done')
  jobs.deleteExpired()
  assert.throws(() => minds.diary(id, 0), { code: 'UNKNOWN_JOB' })
})
