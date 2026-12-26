import assert from 'node:assert/strict'
import { test } from 'node:test'
import { memoryStorage } from './support/memory-storage.ts'

Object.assign(globalThis, { localStorage: memoryStorage() })
const { credits, exportBelongings, freshWallets, importBelongings, session } = await import('../src/app/belongings.ts')

const wallet = { address: '0x01', key: '0x05' } as const
const credit = (message: `0x${string}`) => ({ denomination: 10, message, signature: '0x' }) as const

test('restoring a backup adds what is missing and keeps what is here', () => {
  credits.update(() => [credit('0x01'), credit('0x02')])
  freshWallets.update(() => [wallet])
  session.update(() => 'old session')
  const backup = exportBelongings()

  credits.update(() => [credit('0x02'), credit('0x03')])
  freshWallets.update(() => [])
  session.update(() => 'new session')
  assert.deepEqual(importBelongings(backup), { isSessionLeftOut: true })

  assert.deepEqual(credits.value.map(({ message }) => message), ['0x02', '0x03', '0x01'])
  assert.deepEqual(freshWallets.value, [wallet])
  assert.equal(session.value, 'new session')
})

test('a browser without a session takes over the one in the backup', () => {
  session.update(() => 'old session')
  const backup = exportBelongings()
  assert.deepEqual(importBelongings(backup), { isSessionLeftOut: false })

  session.update(() => null)
  assert.deepEqual(importBelongings(backup), { isSessionLeftOut: false })
  assert.equal(session.value, 'old session')
})
