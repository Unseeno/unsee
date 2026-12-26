import { SafeStorage, type Disk, type Snapshot } from './safe-storage.ts'

const DATABASE = 'unseeno'
const STORE = 'copies'
const LATEST = 'latest'

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function browserDisk(): Promise<Disk> {
  const database = await openDatabase()
  return {
    read: () =>
      new Promise((resolve, reject) => {
        const request = database.transaction(STORE).objectStore(STORE).get(LATEST)
        request.onsuccess = () => resolve(request.result as Snapshot | undefined)
        request.onerror = () => reject(request.error)
      }),
    write: (snapshot) =>
      new Promise((resolve, reject) => {
        // Strict: the browser reports success only after the operating system wrote it to disk.
        const transaction = database.transaction(STORE, 'readwrite', { durability: 'strict' })
        const store = transaction.objectStore(STORE)
        const known = store.get(LATEST)
        known.onsuccess = () => {
          // Another tab may have been faster with a later change.
          const latest = known.result as Snapshot | undefined
          if (!latest || latest.revision <= snapshot.revision) store.put(snapshot, LATEST)
        }
        transaction.oncomplete = () => resolve()
        transaction.onabort = () => reject(transaction.error)
      }),
  }
}

/** Some private windows have no database. Nothing outlives those windows anyway. */
const disk = globalThis.indexedDB ? await browserDisk().catch(() => undefined) : undefined

export const browserStorage = new SafeStorage(localStorage, disk)

// Whoever reads a stored value imports this file, so a crash is repaired before the first read.
await browserStorage.restore().catch(() => {})
