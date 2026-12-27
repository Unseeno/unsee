import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bytesToHex, hexToBytes, type Hex } from 'viem'
import { keepNewest } from './backup.ts'
import { openSealed, seal, type SealKeys } from './crypto/sealed-box.ts'

const NAME = /^unseeno-\d{8}T\d{4}\.db$/

/** Encrypts a backup and saves it outside the server. The database itself never touches this disk. Returns the file. */
export async function saveSealed(folder: string, name: string, database: Uint8Array, publicKey: Hex): Promise<string> {
  if (!NAME.test(name)) throw new Error(`Unexpected backup name: ${name}`)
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
