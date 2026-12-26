import {
  constants,
  createPrivateKey,
  createPublicKey,
  generateKeyPair,
  privateDecrypt,
  publicEncrypt,
  verify,
  type KeyObject,
} from 'node:crypto'
import { promisify } from 'node:util'
import { bytesToHex, hexToBytes, type Hex } from 'viem'
import { AppError } from '../errors.ts'
import { DENOMINATIONS, type BlindedCredit, type CreditToken, type Denomination, type IssuerPublicKeys } from './types.ts'

const MODULUS_BITS = 2048
const SHA384_BYTES = 48

export type IssuerKeys = Record<Denomination, string>

/** Signs blinded credits and checks unblinded ones, following RFC 9474 (RSABSSA-SHA384-PSS-Randomized). */
export class CreditIssuer {
  readonly publicKeys: IssuerPublicKeys
  readonly #privateKeys: Record<Denomination, KeyObject>
  readonly #publicKeys: Record<Denomination, KeyObject>

  constructor(keys: IssuerKeys) {
    this.#privateKeys = forEachDenomination((denomination) => createPrivateKey(keys[denomination]))
    this.#publicKeys = forEachDenomination((denomination) => createPublicKey(this.#privateKeys[denomination]))
    this.publicKeys = forEachDenomination((denomination) => bytesToHex(this.#publicKeys[denomination].export({ type: 'spki', format: 'der' })))
  }

  signBlinded({ denomination, blindedMessage }: BlindedCredit): Hex {
    const key = this.#privateKeys[denomination]
    const message = hexToBytes(blindedMessage)
    if (message.length !== MODULUS_BITS / 8) throw invalidBlindedMessage()
    let signature: Buffer
    try {
      signature = privateDecrypt({ key, padding: constants.RSA_NO_PADDING }, message)
    } catch {
      throw invalidBlindedMessage()
    }
    // RFC 9474 requires this check: a faulty RSA result could reveal the private key.
    if (!publicEncrypt({ key, padding: constants.RSA_NO_PADDING }, signature).equals(message)) {
      throw new Error('RSA signing fault')
    }
    return bytesToHex(signature)
  }

  isValid({ denomination, message, signature }: CreditToken): boolean {
    return verify(
      'sha384',
      hexToBytes(message),
      { key: this.#publicKeys[denomination], padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: SHA384_BYTES },
      hexToBytes(signature),
    )
  }
}

export async function generateIssuerKeys(): Promise<IssuerKeys> {
  const pems = await Promise.all(DENOMINATIONS.map(generatePrivateKeyPem))
  return forEachDenomination((denomination) => pems[DENOMINATIONS.indexOf(denomination)]!)
}

async function generatePrivateKeyPem(): Promise<string> {
  const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: MODULUS_BITS })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

function invalidBlindedMessage(): AppError {
  return new AppError(400, 'INVALID_BLINDED_MESSAGE', 'Blinded message does not fit the issuer key')
}

function forEachDenomination<T>(create: (denomination: Denomination) => T): Record<Denomination, T> {
  return { 100: create(100), 10: create(10), 1: create(1) }
}
