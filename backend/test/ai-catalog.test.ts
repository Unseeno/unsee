import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test, type Mock } from 'node:test'
import { ModelCatalog } from '../src/ai/catalog.ts'

const MINUTE_MS = 60_000
const UNAVAILABLE = { status: 502, code: 'AI_UNAVAILABLE' }

const cost = (amount: number) => ({ amount, scale: 6, currency: 'USD' })
const modelList = {
  models: [
    {
      modelId: 'verifiable',
      inputCostPerToken: cost(1),
      outputCostPerToken: cost(2),
      metadata: { verifiable: true },
    },
    { modelId: 'ordinary', inputCostPerToken: cost(1), outputCostPerToken: cost(2) },
  ],
}

let isProviderUp: boolean
let request: Mock<typeof fetch>
let catalog: ModelCatalog

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  mock.method(console, 'error', () => {})
  isProviderUp = true
  request = mock.method(globalThis, 'fetch', async () => {
    if (!isProviderUp) throw new TypeError('fetch failed')
    return Response.json(modelList)
  })
  catalog = new ModelCatalog('http://provider.test')
})

afterEach(() => mock.reset())

test('lists only models that run in a verifiable enclave', async () => {
  assert.deepEqual([...(await catalog.prices())], [['verifiable', { input: 1, output: 2 }]])
})

test('asks the provider again after ten minutes', async () => {
  await catalog.prices()
  mock.timers.tick(9 * MINUTE_MS)
  await catalog.prices()
  assert.equal(request.mock.callCount(), 1)

  mock.timers.tick(MINUTE_MS)
  await catalog.prices()
  assert.equal(request.mock.callCount(), 2)
})

test('keeps using the last list for an hour while the provider is down', async () => {
  await catalog.prices()
  isProviderUp = false

  mock.timers.tick(59 * MINUTE_MS)
  assert.equal((await catalog.prices()).size, 1)

  mock.timers.tick(MINUTE_MS)
  await assert.rejects(catalog.prices(), UNAVAILABLE)
})

test('asks a failing provider at most once a minute', async () => {
  isProviderUp = false
  await assert.rejects(catalog.prices(), UNAVAILABLE)
  mock.timers.tick(MINUTE_MS - 1)
  await assert.rejects(catalog.prices(), UNAVAILABLE)
  assert.equal(request.mock.callCount(), 1)

  isProviderUp = true
  mock.timers.tick(1)
  assert.equal((await catalog.prices()).size, 1)
})

test('simultaneous calls share one request', async () => {
  const lists = await Promise.all([catalog.prices(), catalog.prices(), catalog.prices()])
  assert.deepEqual(lists.map((list) => list.size), [1, 1, 1])
  assert.equal(request.mock.callCount(), 1)
})
