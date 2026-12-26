import { bytesToHex, concat, hexToBytes, size, slice, type Hex } from 'viem'

/**
 * Anonymous public-key encryption with WebCrypto only, so browsers and Node share this file.
 * Layout: ephemeral X25519 public key (32 bytes), then AES-256-GCM ciphertext and tag.
 */

const PUBLIC_KEY_BYTES = 32
const CONTEXT = new TextEncoder().encode('unseeno sealed box v1')

export interface SealKeys {
  publicKey: Hex
  /** PKCS#8. */
  privateKey: Hex
}

export async function generateSealKeys(): Promise<SealKeys> {
  const pair = await generateX25519()
  return {
    publicKey: bytesToHex(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: bytesToHex(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))),
  }
}

export async function seal(recipient: Hex, message: Uint8Array): Promise<Hex> {
  const ephemeral = await generateX25519()
  const ephemeralPublic = bytesToHex(new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey)))
  const { key, iv } = await deriveCipher(ephemeral.privateKey, recipient, ephemeralPublic, recipient)
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, Uint8Array.from(message))
  return concat([ephemeralPublic, bytesToHex(new Uint8Array(ciphertext))])
}

/** Rejects if the message was changed or sealed to another key. */
export async function openSealed(keys: SealKeys, sealed: Hex): Promise<Uint8Array> {
  if (size(sealed) <= PUBLIC_KEY_BYTES) throw new Error('Sealed message is too short')
  const ephemeralPublic = slice(sealed, 0, PUBLIC_KEY_BYTES)
  const privateKey = await crypto.subtle.importKey('pkcs8', bytesOf(keys.privateKey), 'X25519', false, ['deriveBits'])
  const { key, iv } = await deriveCipher(privateKey, ephemeralPublic, ephemeralPublic, keys.publicKey)
  const message = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, bytesOf(slice(sealed, PUBLIC_KEY_BYTES)))
  return new Uint8Array(message)
}

/** The ephemeral key makes every derived key unique, so the IV can be derived along with it. */
async function deriveCipher(privateKey: CryptoKey, peer: Hex, ephemeralPublic: Hex, recipient: Hex) {
  const peerKey = await crypto.subtle.importKey('raw', bytesOf(peer), 'X25519', false, [])
  const shared = await crypto.subtle.deriveBits({ name: 'X25519', public: peerKey }, privateKey, 256)
  const secret = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits'])
  const derived = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: bytesOf(concat([ephemeralPublic, recipient])), info: CONTEXT },
    secret,
    (32 + 12) * 8,
  )
  const key = await crypto.subtle.importKey('raw', derived.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt'])
  return { key, iv: derived.slice(32) }
}

async function generateX25519(): Promise<CryptoKeyPair> {
  return (await crypto.subtle.generateKey('X25519', true, ['deriveBits'])) as CryptoKeyPair
}

function bytesOf(hex: Hex): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hexToBytes(hex))
}
