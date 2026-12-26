import assert from 'node:assert/strict'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { createWorkspace } from './support/workspace.ts'

const OPENERS = 4
const ROUNDS = 50

/** Opens one new database per round, at the same moment as the other workers. */
const OPEN_TOGETHER = `
  const { parentPort, workerData } = require('node:worker_threads')
  const { barrier, directory, openers, rounds, moduleUrl } = workerData
  const arrived = new Int32Array(barrier)
  import(moduleUrl).then(({ openDatabase }) => {
    const errors = []
    for (let round = 0; round < rounds; round++) {
      Atomics.add(arrived, round, 1)
      while (Atomics.load(arrived, round) < openers);
      try {
        openDatabase(directory + '/' + round + '.db').close()
      } catch (error) {
        errors.push(error.message)
      }
    }
    parentPort.postMessage(errors)
  })
`

test('the API and the engine can create the database at the same moment', async () => {
  const directory = createWorkspace('database')
  const workerData = {
    barrier: new SharedArrayBuffer(ROUNDS * Int32Array.BYTES_PER_ELEMENT),
    directory,
    openers: OPENERS,
    rounds: ROUNDS,
    moduleUrl: new URL('../src/db.ts', import.meta.url).href,
  }
  const workers = Array.from({ length: OPENERS }, () => new Worker(OPEN_TOGETHER, { eval: true, workerData }))
  const exits = workers.map((worker) => once(worker, 'exit'))
  const errors = await Promise.all(workers.map(async (worker) => (await once(worker, 'message'))[0]))
  await Promise.all(exits)
  rmSync(directory, { recursive: true, force: true })
  assert.deepEqual(errors.flat(), [])
})
