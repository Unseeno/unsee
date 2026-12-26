import { signal, type ReadonlySignal } from '@preact/signals'
import { browserStorage } from './browser-storage.ts'
import { STORAGE_PREFIX, type SafeStorage } from './safe-storage.ts'

export interface Persisted<T> extends ReadonlySignal<T> {
  /** Applies the change to what is stored right now, which another tab may have written. */
  update(change: (current: T) => T): void
}

/** A signal kept in this browser. Some of these values are money, so writes never start from a stale copy. */
export function persisted<T>(name: string, initial: T, storage: SafeStorage = browserStorage): Persisted<T> {
  function read(): T {
    const text = storage.get(name)
    if (text === null) return initial
    try {
      return fromText(text) as T
    } catch {
      storage.set(`${name}.damaged`, text)
      storage.delete(name)
      return initial
    }
  }

  const state = signal(read())
  globalThis.addEventListener?.('storage', (event) => {
    if ((event as StorageEvent).key === STORAGE_PREFIX + name) state.value = read()
  })

  return Object.assign(state, {
    update(change: (current: T) => T) {
      const next = change(read())
      storage.set(name, toText(next))
      state.value = next
    },
  })
}

/** JSON that keeps bigints apart from text and numbers. */
export function toText(value: unknown): string {
  return JSON.stringify(value, (_, part) => (typeof part === 'bigint' ? { bigint: part.toString() } : part))
}

export function fromText(text: string): unknown {
  return JSON.parse(text, (_, part) => {
    const isBigint = typeof part === 'object' && part !== null && Object.keys(part).length === 1 && 'bigint' in part
    return isBigint ? BigInt(part.bigint) : part
  })
}
