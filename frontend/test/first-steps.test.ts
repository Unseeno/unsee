import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstSteps, type Progress } from '../src/app/first-steps.ts'

const nothing: Progress = { hasWallet: false, eth: 0n, pocket: 0, loaded: 0 }
const doneIn = (progress: Partial<Progress>) => firstSteps({ ...nothing, ...progress }).map(({ isDone }) => isDone)

test('starts with a wallet', () => {
  assert.deepEqual(doneIn({}), [false, false, false, false])
})

test('ticks off what is there, in whatever order it came', () => {
  assert.deepEqual(doneIn({ hasWallet: true }), [true, false, false, false])
  assert.deepEqual(doneIn({ hasWallet: true, eth: 1n }), [true, true, false, false])
  assert.deepEqual(doneIn({ loaded: 10 }), [false, false, true, false])
})

test('credits in the pocket still have to be loaded, and the step says so', () => {
  const step = firstSteps({ ...nothing, hasWallet: true, eth: 1n, pocket: 100 })[2]!
  assert.equal(step.isDone, false)
  assert.match(step.text, /Load/)
})

test('a balance that is still being read is not called empty', () => {
  assert.match(firstSteps({ ...nothing, hasWallet: true, eth: undefined })[1]!.text, /Looking/)
})
