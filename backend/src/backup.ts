import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { openDatabase, transaction } from './db.ts'

/** Whatever is worth money. Orders, diaries and deals stay out, because people are told that those get erased. So do the wallets that claimed today. */
const TABLES = ['sessions', 'chat_holds', 'spent_credits']
/** Comparing many copies would show when each session was used. */
const KEPT = 2

/** Copies the credits into a database of their own, in a folder next to the original. Returns the file. */
export function backUpCredits(databaseFile: string, now: Date): string {
  const folder = join(dirname(databaseFile), 'backups')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const prefix = `${basename(databaseFile, '.db')}-`
  const file = join(folder, `${prefix}${now.toISOString().slice(0, 16).replace(/[-:]/g, '')}.db`)
  const unfinished = `${file}.part`
  rmSync(unfinished, { force: true })

  const copy = openDatabase(unfinished)
  try {
    copy.prepare('ATTACH DATABASE ? AS live').run(databaseFile)
    transaction(copy, () => TABLES.forEach((table) => copy.exec(`INSERT INTO main.${table} SELECT * FROM live.${table}`)))
  } finally {
    copy.close()
  }
  renameSync(unfinished, file)

  keepNewest(folder, prefix, '.db')
  return file
}

/** Deletes all backups but the last ones. Their names start with the same words and sort by time. */
export function keepNewest(folder: string, prefix: string, suffix: string): void {
  const copies = readdirSync(folder).filter((name) => name.startsWith(prefix) && name.endsWith(suffix)).sort()
  for (const name of copies.slice(0, -KEPT)) rmSync(join(folder, name))
}
