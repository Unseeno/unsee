import { bytesToHex, concatHex, isAddressEqual, recoverMessageAddress, sliceHex, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { decrypt, encrypt } from '../crypto/secret-box.ts'

export interface DealMessage {
  /** The address of the key that signed it. Everyone has another one for each deal. */
  writer: Address
  /** Counts everyone but the seller in order of their first message. Undefined for the seller. */
  guest: number | undefined
  text: string
}

interface Draft {
  /** Of the deal. */
  id: string
  /** From the deal link. */
  secret: Hex
  /** The private key the writer signs messages with. It never holds money. */
  voice: Hex
  sentAt: number
  text: string
}

/**
 * A salt for the seller's order that names the key the seller's messages are signed with. The seller signs the
 * order, so nobody else with the link can speak for them.
 */
export function saltFor(voice: Hex): Hex {
  return concatHex([bytesToHex(crypto.getRandomValues(new Uint8Array(12))), privateKeyToAccount(voice).address])
}

export async function writeMessage({ id, secret, voice, sentAt, text }: Draft): Promise<Hex> {
  const signature = await privateKeyToAccount(voice).signMessage({ message: signedText(id, sentAt, text) })
  return encrypt(new TextEncoder().encode(JSON.stringify({ sentAt, text, signature })), secret)
}

/** Everyone with the link can add messages, so unreadable and repeated ones are skipped. */
export async function readMessages(
  stored: { ciphertext: Hex }[],
  { id, secret, salt }: { id: string; secret: Hex; salt: Hex },
): Promise<DealMessage[]> {
  const sellerVoice = sliceHex(salt, 12)
  const opened = await Promise.all(stored.map(({ ciphertext }) => openMessage(ciphertext, id, secret).catch(() => undefined)))
  const messages = new Map<string, DealMessage>()
  const guests: Address[] = []
  for (const message of opened) {
    if (!message) continue
    const { writer, sentAt, text } = message
    const key = `${writer} ${sentAt} ${text}`
    if (messages.has(key)) continue
    const isFromSeller = isAddressEqual(writer, sellerVoice)
    if (!isFromSeller && !guests.includes(writer)) guests.push(writer)
    messages.set(key, { writer, guest: isFromSeller ? undefined : guests.indexOf(writer) + 1, text })
  }
  return [...messages.values()]
}

async function openMessage(ciphertext: Hex, id: string, secret: Hex) {
  const { sentAt, text, signature } = JSON.parse(new TextDecoder().decode(await decrypt(ciphertext, secret)))
  if (typeof text !== 'string' || typeof sentAt !== 'number') throw new Error('Not a message')
  return { writer: await recoverMessageAddress({ message: signedText(id, sentAt, text), signature }), sentAt, text }
}

const signedText = (id: string, sentAt: number, text: string) => `Unseeno deal ${id}\n${sentAt}\n${text}`
