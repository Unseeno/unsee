import { bytesToHex, erc20Abi, isAddressEqual, type Address, type Hex } from 'viem'
import { hashSwap, readSettlement } from '../../../backend/src/chain/seaport.ts'
import { acceptCall, dealSwap, decryptMessage, encryptMessage, openDeal, sealDeal, type DealTerms } from '../../../backend/src/client/otc.ts'
import { deals, needsBackup, session, type Deal } from './belongings.ts'
import { chain, chainTime, readToken } from './chain.ts'
import { openServer } from './config.ts'
import { refreshSession } from './credits-desk.ts'
import { makeSpendable, remember } from './funds.ts'
import type { DealReference } from './route.ts'
import { cancelSwaps, readAllowance, readCounter, signSwap } from './seaport.ts'
import { ETH, type Token } from './tokens.ts'
import { refuseContractWallet, send } from './wallet.ts'

export interface Offer {
  gives: { token: Token; amount: bigint }
  wants: { token: Token; amount: bigint }
  /** Undefined lets anyone with the link take the deal. */
  buyer: Address | undefined
  days: number
}

/** `uncovered` when the seller no longer has the goods, which stay in their wallet until someone pays. */
export type DealStatus = 'open' | 'paid' | 'cancelled' | 'expired' | 'uncovered'

export interface DealView {
  deal: Deal
  status: DealStatus
}

export interface Message {
  isMine: boolean
  text: string
}

/** A deal that is signed and encrypted, but not with our server yet. */
interface ReadyDeal {
  ciphertext: Hex
  deal: Omit<Deal, 'id'>
}

export async function prepareDeal({ gives, wants, buyer, days }: Offer, seller: Address, step: (text: string) => void): Promise<ReadyDeal> {
  await refuseContractWallet(seller)
  const [counter, now] = await Promise.all([readCounter(seller), chainTime()])
  await makeSpendable(gives.token, gives.amount, seller, step)
  const terms: DealTerms = {
    seller,
    gives: { token: gives.token.address, amount: gives.amount },
    wants: { token: wants.token.address, amount: wants.amount },
    payout: seller,
    buyer,
    deadline: BigInt(now + days * 86_400),
    counter,
    salt: bytesToHex(crypto.getRandomValues(new Uint8Array(32))),
  }
  step('Sign in your wallet')
  const signed = { terms, signature: await signSwap(dealSwap(terms)) }
  const { ciphertext, secret } = await sealDeal(signed)
  return { ciphertext, deal: { secret, signed, gives, wants } }
}

/** Leaves the encrypted terms with our server, where the link finds them. */
export async function publishDeal({ ciphertext, deal }: ReadyDeal): Promise<void> {
  const expiresAt = Number(deal.signed.terms.deadline)
  const { id } = await openServer().api.post<{ id: string }>('/otc/deals', { ciphertext, expiresAt }, session.value ?? undefined)
  deals.update((current) => [{ ...deal, id }, ...current])
  remember(deal.gives.token)
  remember(deal.wants.token)
  needsBackup.update(() => true)
  refreshSession().catch(() => {}) // the deal stands, whether or not this works
}

export async function viewDeal(deal: Deal): Promise<DealView> {
  return { deal, status: await statusOf(deal) }
}

/** Reads the encrypted terms behind a link. */
export async function openSharedDeal({ id, secret }: DealReference): Promise<Deal> {
  const { ciphertext } = await openServer().api.get<{ ciphertext: Hex }>(`/otc/deals/${id}`)
  const signed = await openDeal(ciphertext, secret)
  const { gives, wants } = signed.terms
  const [given, wanted] = await Promise.all([readToken(gives.token), readToken(wants.token)])
  return { id, secret, signed, gives: { token: given, amount: gives.amount }, wants: { token: wanted, amount: wants.amount } }
}

export async function takeDeal({ signed, gives, wants }: Deal, buyer: Address, step: (text: string) => void): Promise<void> {
  if (wants.token !== ETH) await makeSpendable(wants.token, wants.amount, buyer, step)
  step('Confirm in your wallet')
  await send(acceptCall(signed, buyer))
  remember(gives.token)
}

export const cancelDeal = ({ signed }: Deal) => cancelSwaps([dealSwap(signed.terms)])

export function forgetDeal({ id }: Deal): void {
  deals.update((current) => current.filter((deal) => deal.id !== id))
}

export async function readMessages({ id, secret, signed }: Deal, reader: Address | undefined): Promise<Message[]> {
  const { messages } = await openServer().api.get<{ messages: { ciphertext: Hex }[] }>(`/otc/deals/${id}/messages`)
  const isSeller = reader !== undefined && isAddressEqual(reader, signed.terms.seller)
  return Promise.all(
    messages.map(async ({ ciphertext }) => {
      const { fromSeller, text } = JSON.parse(await decryptMessage(ciphertext, secret)) as { fromSeller: boolean; text: string }
      return { isMine: fromSeller === isSeller, text }
    }),
  )
}

export async function sendMessage({ id, secret, signed }: Deal, writer: Address | undefined, text: string): Promise<void> {
  const fromSeller = writer !== undefined && isAddressEqual(writer, signed.terms.seller)
  await openServer().api.post(`/otc/deals/${id}/messages`, { ciphertext: await encryptMessage(JSON.stringify({ fromSeller, text }), secret) })
}

async function statusOf({ signed: { terms } }: Deal): Promise<DealStatus> {
  const { seller, gives, deadline, counter } = terms
  const [{ isCancelled, filled }, currentCounter, held, allowed, now] = await Promise.all([
    readSettlement(chain, hashSwap(dealSwap(terms))),
    readCounter(seller),
    chain.readContract({ address: gives.token, abi: erc20Abi, functionName: 'balanceOf', args: [seller] }),
    readAllowance(gives.token, seller),
    chainTime(),
  ])
  if (filled.numerator > 0n) return 'paid'
  if (isCancelled || currentCounter !== counter) return 'cancelled'
  if (now >= deadline) return 'expired'
  return held < gives.amount || allowed < gives.amount ? 'uncovered' : 'open'
}
