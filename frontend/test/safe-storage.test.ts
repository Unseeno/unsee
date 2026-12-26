import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SafeStorage, type Snapshot } from '../src/app/safe-storage.ts'
import { memoryStorage } from './support/memory-storage.ts'

function fakeDisk(snapshot?: Snapshot) {
  const disk = {
    snapshot,
    writes: 0,
    isFull: false,
    read: async () => disk.snapshot,
    write: async (next: Snapshot) => {
      if (disk.isFull) throw new Error('Quota exceeded')
      disk.writes++
      disk.snapshot = next
    },
  }
  return disk
}

test('what was saved before a crash comes back', async () => {
  const disk = fakeDisk()
  const before = new SafeStorage(memoryStorage({ 'unseeno.credits': 'old' }), disk)
  before.set('credits', 'new')
  before.set('session', 'bearer')
  await before.saved()

  // The browser went down before it wrote its own storage to disk.
  const after = new SafeStorage(memoryStorage({ 'unseeno.credits': 'old' }), disk)
  await after.restore()
  assert.equal(after.get('credits'), 'new')
  assert.equal(after.get('session'), 'bearer')
})

test('something erased before a crash stays erased', async () => {
  const disk = fakeDisk({ revision: 2, entries: { 'unseeno.credits': 'kept' } })
  const browser = memoryStorage({ 'unseeno.revision': '1', 'unseeno.credits': 'kept', 'unseeno.missions': 'secret plan' })
  await new SafeStorage(browser, disk).restore()
  assert.equal(browser.getItem('unseeno.missions'), null)
})

test('an older copy never replaces what the browser holds', async () => {
  const disk = fakeDisk({ revision: 3, entries: { 'unseeno.credits': 'spent long ago' } })
  const storage = new SafeStorage(memoryStorage({ 'unseeno.revision': '4', 'unseeno.credits': 'current' }), disk)
  await storage.restore()
  assert.equal(storage.get('credits'), 'current')
})

test('belongings from before there was a copy are copied at the start', async () => {
  const disk = fakeDisk()
  const storage = new SafeStorage(memoryStorage({ 'unseeno.credits': 'current' }), disk)
  await storage.restore()
  await storage.saved()
  assert.equal(disk.snapshot!.entries['unseeno.credits'], 'current')
})

test('other data of the site is left alone', async () => {
  const disk = fakeDisk({ revision: 1, entries: {} })
  const browser = memoryStorage({ theme: 'dark' })
  const storage = new SafeStorage(browser, disk)
  await storage.restore()
  storage.set('credits', 'x')
  await storage.saved()
  assert.equal(browser.getItem('theme'), 'dark')
  assert.deepEqual(Object.keys(disk.snapshot!.entries), ['unseeno.credits'])
})

test('changes in a row are written together, the last one included', async () => {
  const disk = fakeDisk()
  const storage = new SafeStorage(memoryStorage(), disk)
  for (const text of ['1', '2', '3']) storage.set('credits', text)
  await storage.saved()
  assert.equal(disk.snapshot!.entries['unseeno.credits'], '3')
  assert.equal(disk.writes, 1)
})

test('a change during a write is part of what the next step waits for', async () => {
  const disk = fakeDisk()
  const storage = new SafeStorage(memoryStorage(), disk)
  const write = disk.write
  disk.write = async (next) => {
    disk.write = write
    await write(next)
    storage.set('credits', 'late')
  }
  storage.set('credits', 'early')
  await storage.saved()
  assert.equal(disk.snapshot!.entries['unseeno.credits'], 'late')
})

test('a copy that failed stops the next step, until one works', async () => {
  const disk = fakeDisk()
  const storage = new SafeStorage(memoryStorage(), disk)
  disk.isFull = true
  storage.set('credits', '1')
  await assert.rejects(storage.saved(), /could not save/)
  disk.isFull = false
  await storage.saved()
  assert.equal(disk.snapshot!.entries['unseeno.credits'], '1')
})
