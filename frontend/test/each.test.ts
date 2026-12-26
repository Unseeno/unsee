import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eachInTurn } from '../src/app/each.ts'

test('one failure does not stop the rest, and is still reported', async () => {
  const done: number[] = []
  const work = eachInTurn([1, 2, 3], async (item) => {
    if (item === 1) throw new Error('first')
    if (item === 3) throw new Error('third')
    done.push(item)
  })
  await assert.rejects(work, { message: 'first' })
  assert.deepEqual(done, [2])
})
