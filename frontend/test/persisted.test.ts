import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SafeStorage } from '../src/app/safe-storage.ts'
import { memoryStorage } from './support/memory-storage.ts'

Object.assign(globalThis, { localStorage: memoryStorage() })
const { persisted } = await import('../src/app/persisted.ts')

const freshStorage = () => new SafeStorage(memoryStorage(), undefined)

test('values survive a reload, big numbers included', () => {
  const storage = freshStorage()
  persisted('notes', [] as { value: bigint }[], storage).update((notes) => [...notes, { value: 2n ** 200n }])
  assert.deepEqual(persisted('notes', [] as { value: bigint }[], storage).value, [{ value: 2n ** 200n }])
})

test('text that looks like a number stays text', () => {
  const storage = freshStorage()
  persisted('names', [] as string[], storage).update(() => ['12n', '12'])
  assert.deepEqual(persisted('names', [] as string[], storage).value, ['12n', '12'])
})

test('a tab never overwrites what another tab saved', () => {
  const storage = freshStorage()
  const [first, second] = [persisted('credits', [] as number[], storage), persisted('credits', [] as number[], storage)]
  first.update((credits) => [...credits, 100])
  second.update((credits) => [...credits, 10])
  assert.deepEqual(second.value, [100, 10])
})

test('damaged data is kept aside instead of being replaced', () => {
  const storage = freshStorage()
  storage.set('credits', '{broken')
  assert.deepEqual(persisted('credits', [] as number[], storage).value, [])
  assert.equal(storage.get('credits.damaged'), '{broken')
})
