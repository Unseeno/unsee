import { encodeAbiParameters, keccak256, type Hex } from 'viem'
import type { BlindedCredit } from './types.ts'

/** Ties a payment or a stake claim to exactly these blinded credits. */
export function orderIdOf(blinded: BlindedCredit[]): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'uint256[]' }, { type: 'bytes[]' }],
      [blinded.map((credit) => BigInt(credit.denomination)), blinded.map((credit) => credit.blindedMessage)],
    ),
  )
}
