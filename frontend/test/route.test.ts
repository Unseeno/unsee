import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dealLink, parseRoute } from '../src/app/route.ts'

const KEY = `0x${'ab'.repeat(32)}` as const

test('a deal link opens the deal it was made for', () => {
  const link = new URL(dealLink('https://unseeno.example', { id: 'q3-_Zx', secret: KEY }))
  assert.deepEqual(parseRoute(link.hash), { room: 'deals', deal: { id: 'q3-_Zx', secret: KEY } })
})

test('the server learns neither the deal nor its key from the link', () => {
  const link = new URL(dealLink('https://unseeno.example', { id: 'q3-_Zx', secret: KEY }))
  assert.equal(link.pathname + link.search, '/app/')
})

test('rooms open by name and anything unknown leads to the trading room', () => {
  assert.deepEqual(parseRoute('#chat'), { room: 'chat' })
  assert.deepEqual(parseRoute(''), { room: 'trade' })
  assert.deepEqual(parseRoute('#nonsense'), { room: 'trade' })
  assert.deepEqual(parseRoute('#deals/broken'), { room: 'deals' })
})

test('a coin can be opened by its address', () => {
  const coin = '0xcf010ba185fd6ee6027b141e2c32614d673f8258'
  assert.deepEqual(parseRoute(`#trade/${coin}`), { room: 'trade', coin })
  assert.deepEqual(parseRoute('#trade/0x12'), { room: 'trade' })
})
