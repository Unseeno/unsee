import type { Hex } from 'viem'

/** Each denomination has its own RSA key, so a signature proves the value of a credit. */
export const DENOMINATIONS = [100, 10, 1] as const
export type Denomination = (typeof DENOMINATIONS)[number]

/** SPKI-encoded RSA public keys. */
export type IssuerPublicKeys = Record<Denomination, Hex>

export interface BlindedCredit {
  denomination: Denomination
  blindedMessage: Hex
}

export interface CreditToken {
  denomination: Denomination
  message: Hex
  signature: Hex
}
