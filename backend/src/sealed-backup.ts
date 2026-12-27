import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bytesToHex, hexToBytes, type Hex } from 'viem'
import { keepNewest } from './backup.ts'
import { openSealed, seal, type SealKeys } from './crypto/sealed-box.ts'

const NAME = /^unseeno-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)\.db$/
/** How far the two computers' clocks may differ. */
const CLOCK_TOLERANCE_MS = 3_600_000

/** The server is not trusted with the name. It ends up in a command and a path, and decides which backups are the newest. */
export function checkName(name: string, now: Date): string {
  const madeAt = Date.parse(name.replace(NAME, '$1-$2-$3T$4:$5Z'))
  if (!NAME.test(name) || Number.isNaN(madeAt)) throw new Error(`Unexpected backup name: ${name}`)
  if (madeAt > now.getTime() + CLOCK_TOLERANCE_MS) throw new Error(`${name} is from the future`)
  return name
}

/** Encrypts a backup and saves it outside the server, under a name that `checkName` let through. The database itself never touches this disk. Returns the file. */
export async function saveSealed(folder: string, name: string, database: Uint8Array, publicKey: Hex): Promise<string> {
  if (!isWholeDatabase(database)) throw new Error(`${name} is not a whole database`)
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${name}.sealed`)
  writeFileSync(`${file}.part`, hexToBytes(await seal(publicKey, database)))
  renameSync(`${file}.part`, file)
  keepNewest(folder, 'unseeno-', '.db.sealed')
  return file
}

/** Rejects if the file was changed or belongs to another key. */
export const openSealedBackup = (file: string, keys: SealKeys): Promise<Uint8Array> => openSealed(keys, bytesToHex(readFileSync(file)))

/** SQLite writes the page size and the number of pages at the start of its file, so a download that broke off shows. */
function isWholeDatabase(bytes: Uint8Array): boolean {
  if (bytes.length < 100 || !new TextDecoder().decode(bytes.subarray(0, 15)).startsWith('SQLite format 3')) return false
  const header = new DataView(bytes.buffer, bytes.byteOffset, 100)
  const pageSize = header.getUint16(16) === 1 ? 65_536 : header.getUint16(16)
  return bytes.length === pageSize * header.getUint32(28)
}
