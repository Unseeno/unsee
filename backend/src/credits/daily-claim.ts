import type { Address } from 'viem'
import { ink } from 'viem/chains'
import { orderIdOf } from './order-id.ts'
import type { BlindedCredit } from './types.ts'

export interface DailyClaim {
  /** The project token. */
  token: Address
  /** Days since 1970, in UTC. */
  day: number
  blinded: BlindedCredit[]
}

/** What a holder signs to claim credits. It commits to the blinded credits, so a copied signature is useless. */
export function dailyClaimTypedData({ token, day, blinded }: DailyClaim) {
  return {
    domain: { name: 'Unseeno Daily Claim', version: '1', chainId: ink.id, verifyingContract: token },
    types: {
      DailyClaim: [
        { name: 'day', type: 'uint256' },
        { name: 'orderId', type: 'bytes32' },
      ],
    },
    primaryType: 'DailyClaim',
    message: { day: BigInt(day), orderId: orderIdOf(blinded) },
  } as const
}
