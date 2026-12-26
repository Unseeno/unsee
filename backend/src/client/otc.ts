import { bytesToHex, decodeAbiParameters, encodeAbiParameters, hexToBytes, isAddressEqual, recoverTypedDataAddress, zeroAddress, type Address, type Hex } from 'viem'
import { SEAPORT } from '../chain/addresses.ts'
import type { Call } from '../chain/router.ts'
import { encodeSettlement, swapTypedData, type Swap } from '../chain/seaport.ts'
import { decrypt, encrypt, generateSecret } from '../crypto/secret-box.ts'

/** What a seller offers. Nothing is on chain until a buyer takes it. */
export interface DealTerms {
  seller: Address
  gives: { token: Address; amount: bigint }
  /** The zero address stands for ETH. */
  wants: { token: Address; amount: bigint }
  /** Receives the payment, and may be a fresh address. */
  payout: Address
  /** The only account that may buy. Without one, the first person with the link can. */
  buyer?: Address | undefined
  /** Unix seconds. */
  deadline: bigint
  /** The seller's counter at Seaport. */
  counter: bigint
  salt: Hex
}

/** Whoever knows this can settle the deal, so it only travels encrypted. */
export interface SignedDeal {
  terms: DealTerms
  signature: Hex
}

const dealParameters = [
  { name: 'seller', type: 'address' },
  { name: 'giveToken', type: 'address' },
  { name: 'giveAmount', type: 'uint256' },
  { name: 'wantToken', type: 'address' },
  { name: 'wantAmount', type: 'uint256' },
  { name: 'payout', type: 'address' },
  { name: 'buyer', type: 'address' },
  { name: 'deadline', type: 'uint256' },
  { name: 'counter', type: 'uint256' },
  { name: 'salt', type: 'bytes32' },
  { name: 'signature', type: 'bytes' },
] as const

/** The swap that the seller signs and that settles the deal in one transaction. */
export function dealSwap({ seller, gives, wants, payout, buyer = zeroAddress, deadline, counter, salt }: DealTerms): Swap {
  return { offerer: seller, settler: buyer, gives, wants: [{ ...wants, recipient: payout }], isDivisible: false, deadline, counter, salt }
}

/** `secret` belongs in the fragment of the deal link, which browsers never send to the server. */
export async function sealDeal({ terms, signature }: SignedDeal): Promise<{ ciphertext: Hex; secret: Hex }> {
  const { seller, gives, wants, payout, buyer = zeroAddress, deadline, counter, salt } = terms
  const encoded = encodeAbiParameters(dealParameters, [
    seller, gives.token, gives.amount, wants.token, wants.amount, payout, buyer, deadline, counter, salt, signature,
  ])
  const secret = generateSecret()
  return { ciphertext: await encrypt(hexToBytes(encoded), secret), secret }
}

/** Refuses a deal that its seller did not sign, because anyone can make a link. */
export async function openDeal(ciphertext: Hex, secret: Hex): Promise<SignedDeal> {
  const [seller, giveToken, giveAmount, wantToken, wantAmount, payout, buyer, deadline, counter, salt, signature] = decodeAbiParameters(
    dealParameters,
    bytesToHex(await decrypt(ciphertext, secret)),
  )
  const terms = {
    seller,
    gives: { token: giveToken, amount: giveAmount },
    wants: { token: wantToken, amount: wantAmount },
    payout,
    ...(buyer !== zeroAddress && { buyer }),
    deadline,
    counter,
    salt,
  }
  const signer = await recoverTypedDataAddress({ ...swapTypedData(dealSwap(terms)), signature })
  if (!isAddressEqual(signer, seller)) throw new Error('The seller did not sign this deal')
  return { terms, signature }
}

/** Pays the seller and brings the tokens to the buyer, or does nothing at all. */
export function acceptCall({ terms, signature }: SignedDeal, buyer: Address): Call {
  const { wants } = terms
  return {
    target: SEAPORT,
    value: wants.token === zeroAddress ? wants.amount : 0n,
    data: encodeSettlement(dealSwap(terms), signature, buyer),
  }
}
