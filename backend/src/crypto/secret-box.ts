import { bytesToHex, concat, hexToBytes, slice, type Hex } from 'viem'

/** AES-256-GCM with a random IV in front. Runs in browsers and Node. */

const IV_BYTES = 12

export function generateSecret(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)))
}

export async function encrypt(message: Uint8Array, secret: Hex): Promise<Hex> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const key = await importSecret(secret)
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Uint8Array.from(message))
  return concat([bytesToHex(iv), bytesToHex(new Uint8Array(ciphertext))])
}

export async function decrypt(box: Hex, secret: Hex): Promise<Uint8Array> {
  const iv = Uint8Array.from(hexToBytes(slice(box, 0, IV_BYTES)))
  const ciphertext = Uint8Array.from(hexToBytes(slice(box, IV_BYTES)))
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await importSecret(secret), ciphertext))
}

function importSecret(secret: Hex): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', Uint8Array.from(hexToBytes(secret)), 'AES-GCM', false, ['encrypt', 'decrypt'])
}
