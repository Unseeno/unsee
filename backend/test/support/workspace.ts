import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'

/** Inside the project, so large test data never fills up the system drive. */
export const CACHE = join(import.meta.dirname, '..', '..', 'cache')

/** A new directory in the cache. */
export function createWorkspace(name: string): string {
  mkdirSync(CACHE, { recursive: true })
  return mkdtempSync(join(CACHE, `${name}-`))
}
