import { RSABSSA } from '@cloudflare/blindrsa-ts'
import { bytesToHex, hexToBytes, type Hex } from 'viem'
import {
  DENOMINATIONS,
  type BlindedCredit,
  type CreditToken,
  type Denomination,
  type IssuerPublicKeys,
} from '../credits/types.ts'

const suite = RSABSSA.SHA384.PSS.Randomized()

/** Secrets the client must keep until the server has signed the matching blinded credit. */
export interface PendingCredit {
  denomination: Denomination
  message: Hex
  inverse: Hex
}

export async function blindCredits(
  publicKeys: IssuerPublicKeys,
  amount: number,
): Promise<{ pending: PendingCredit[]; blinded: BlindedCredit[] }> {
  const credits = await Promise.all(splitIntoDenominations(amount).map((denomination) => blindOne(publicKeys, denomination)))
  return { pending: credits.map((credit) => credit.pending), blinded: credits.map((credit) => credit.blinded) }
}

/** Throws if the server returned a signature that does not verify. */
export async function unblindCredits(
  publicKeys: IssuerPublicKeys,
  pending: PendingCredit[],
  signatures: Hex[],
): Promise<CreditToken[]> {
  if (signatures.length !== pending.length) throw new Error('Signature count does not match the request')
  return Promise.all(
    pending.map(async ({ denomination, message, inverse }, index) => {
      const signature = await suite.finalize(
        await importPublicKey(publicKeys[denomination]),
        hexToBytes(message),
        hexToBytes(signatures[index]!),
        hexToBytes(inverse),
      )
      return { denomination, message, signature: bytesToHex(signature) }
    }),
  )
}

async function blindOne(publicKeys: IssuerPublicKeys, denomination: Denomination) {
  const message = suite.prepare(crypto.getRandomValues(new Uint8Array(32)))
  const { blindedMsg, inv } = await suite.blind(await importPublicKey(publicKeys[denomination]), message)
  return {
    pending: { denomination, message: bytesToHex(message), inverse: bytesToHex(inv) },
    blinded: { denomination, blindedMessage: bytesToHex(blindedMsg) },
  }
}

function splitIntoDenominations(amount: number): Denomination[] {
  let rest = amount
  return DENOMINATIONS.flatMap((denomination) => {
    const count = Math.floor(rest / denomination)
    rest -= count * denomination
    return Array<Denomination>(count).fill(denomination)
  })
}

function importPublicKey(spki: Hex): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', Uint8Array.from(hexToBytes(spki)), { name: 'RSA-PSS', hash: 'SHA-384' }, true, ['verify'])
}

/** Names a new session. Keep it like a password: whoever has it can spend the balance. */
export function createBearer(): string {
  const base64 = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  return base64.replaceAll('+', '-').replaceAll('/', '_').replace('=', '')
}
