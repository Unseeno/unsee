import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstToAccept } from '../src/app/fallback.ts'

const failing = (status?: number) => Object.assign(new Error('failed'), { status })

test('a busy model or one that cannot prove its enclave makes room for the next', async () => {
  const asked: string[] = []
  const stream = await firstToAccept(['a', 'b', 'c', 'd'], async (model) => {
    asked.push(model)
    if (model === 'a') throw failing(503)
    if (model === 'b') throw failing()
    return `answer of ${model}`
  })
  assert.deepEqual([asked, stream], [['a', 'b', 'c'], 'answer of c'])
})

test('missing credits are not the fault of a model', async () => {
  const asked: string[] = []
  const attempt = firstToAccept(['a', 'b'], async (model) => {
    asked.push(model)
    throw failing(402)
  })
  await assert.rejects(attempt, { status: 402 })
  assert.deepEqual(asked, ['a'])
})

test('gives up after three models, with the last reason', async () => {
  let asked = 0
  await assert.rejects(firstToAccept(['a', 'b', 'c', 'd'], async () => Promise.reject(failing(500 + ++asked))), { status: 503 })
  assert.equal(asked, 3)
})
