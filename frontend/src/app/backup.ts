import { bytesToHex, hexToBytes, type Hex } from 'viem'

const FORMAT = 'unseeno-backup-1'
/** Recommended by OWASP for PBKDF2 with SHA-256. */
const ITERATIONS = 600_000

interface BackupFile {
  format: string
  salt: Hex
  iv: Hex
  data: Hex
}

/** Credits and notes are money for whoever reads them, so they never leave the browser unencrypted. */
export async function sealBackup(contents: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plain = new TextEncoder().encode(contents)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt), plain)
  const file: BackupFile = { format: FORMAT, salt: bytesToHex(salt), iv: bytesToHex(iv), data: bytesToHex(new Uint8Array(data)) }
  return JSON.stringify(file)
}

export async function openBackup(text: string, password: string): Promise<string> {
  const { salt, iv, data } = parse(text)
  const key = await keyFrom(password, bytes(salt))
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, key, bytes(data))
    return new TextDecoder().decode(plain)
  } catch {
    throw new Error('That password doesn’t open this backup.')
  }
}

function parse(text: string): BackupFile {
  try {
    const file = JSON.parse(text) as BackupFile
    if (file.format === FORMAT) return file
  } catch {
    // Reported below, like any other file that isn't ours.
  }
  throw new Error('This is not an Unseeno backup.')
}

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  const parameters = { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }
  return crypto.subtle.deriveKey(parameters, secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

function bytes(hex: Hex): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hexToBytes(hex))
}
