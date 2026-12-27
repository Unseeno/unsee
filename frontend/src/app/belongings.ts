import type { Address, Hex } from 'viem'
import type { SignedDeal } from '../../../backend/src/client/otc.ts'
import type { Pledge } from '../../../backend/src/agent/pledge.ts'
import type { Swap } from '../../../backend/src/chain/seaport.ts'
import type { PendingCredit } from '../../../backend/src/client/credits.ts'
import type { SealKeys } from '../../../backend/src/crypto/sealed-box.ts'
import type { Quote } from '../../../backend/src/credits/quote.ts'
import type { BlindedCredit, CreditToken } from '../../../backend/src/credits/types.ts'
import { fromText, persisted, toText, type Persisted } from './persisted.ts'
import type { ReadyMission } from './agent-desk.ts'
import type { Crossing } from './entry.ts'
import type { MissionDraft } from './order.ts'
import type { Finding, SentMoney } from './stranger.ts'
import type { Token } from './tokens.ts'
import type { Proof } from './trade-proof.ts'
import type { TradeReceipt } from './trade-receipt.ts'

/** Credits that are paid for or claimed, but not signed yet. */
export interface Order {
  pending: PendingCredit[]
  blinded: BlindedCredit[]
  /** What to pay for them, and the transaction that did. */
  quote?: Quote
  paidBy?: Hex | undefined
  /** Set when the credits come from holding the token instead of a payment. */
  claim?: { account: Address; day: number; signature: Hex }
}

export interface Mission {
  /** The server's name for it, and the only way to look it up or stop it. */
  id: string
  /** Empty once the mission is over. */
  sentence: string
  orderHash: Hex
  /** The sell of a round trip. */
  exitHash?: Hex | undefined
  /** What was signed. Needed to cancel it on the chain, and erased when there is nothing left to cancel. */
  swaps: Swap[]
  /** When a transaction of the user made its signatures worthless, in seconds. */
  cancelledAt?: number
  /** The latest block before it was sent, to find its trades on the chain. */
  sentAfter: bigint
  account: Address
  spends: Token
  receives: Token
  runs: number
  expiresAt: number
  /** The price it waits for, in wei per whole token. Erased together with the sentence. */
  waitsAt?: bigint | undefined
  /** What was agreed, to check the trades against. Erased when the check is done. */
  terms?: Terms | undefined
  /** What came out of that check. */
  check?: Check | undefined
  /** Opens the diary of an agent that thinks. */
  diaryKeys?: SealKeys
}

export interface Terms {
  operator: Address
  entry: Pledge
  exit?: Pledge | undefined
}

export interface Check {
  proof: Proof
  /** Lets others repeat the check. Only for orders that waited for a price. */
  receipt?: TradeReceipt | undefined
}

export interface Deal {
  /** Where the server keeps the encrypted terms. */
  id: string
  /** Opens them. */
  secret: Hex
  signed: SignedDeal
  /** The key that signs the seller's messages. Only in the seller's browser. */
  voice?: Hex
  gives: { token: Token; amount: bigint }
  wants: { token: Token; amount: bigint }
}

/** A wallet made in this browser, so its trades have no history to be recognised by. */
export interface FreshWallet {
  address: Address
  key: Hex
}

/** A buy that trades from a wallet made for it alone, and goes out as soon as the money for it is there. */
export interface WaitingBuy {
  wallet: Address
  coin: Token
  draft: MissionDraft
  /** Wei per whole token when it was written. */
  price: bigint
  /** Seconds it lets pass once its money is there. */
  pause: number
  /** Unix time in milliseconds. Set when the money has arrived. */
  leavesAt?: number
  /** Signed, and maybe delivered already. Sending the same order again can never buy twice, but signing another one could. */
  ready?: ReadyMission
  /** What the Stranger Test said about its money. */
  findings?: Finding[]
  crossing?: Crossing
  /** Set when its owner read about a trace and wants to buy all the same. */
  isAccepted?: boolean
}

/** Everything this browser holds that nobody can restore. */
export const credits = persisted<CreditToken[]>('credits', [])
export const orders = persisted<Order[]>('orders', [])
export const session = persisted<string | null>('session', null)
export const missions = persisted<Mission[]>('missions', [])
export const deals = persisted<Deal[]>('deals', [])
/** The keys that sign your messages in other people's deals, by deal. */
export const voices = persisted<Record<string, Hex>>('voices', {})
export const freshWallets = persisted<FreshWallet[]>('wallets', [])
/** No backup has them. Restored next to a wallet with money in it, one could buy a second time. */
export const waitingBuys = persisted<WaitingBuy[]>('waiting-buys', [])
/** Every wallet that was ever connected here, who filled which wallet, and where money went. The Stranger Test compares them. */
export const ownWallets = persisted<Address[]>('own-wallets', [])
export const paidBy = persisted<Record<Address, Address[]>>('paid-by', {})
/** What the Stranger Test found on other chains where a wallet's money came in, by the name of the chain. */
export const foundAbroad = persisted<Record<Address, Record<string, Finding[]>>>('found-by-chain', {})
export const sentMoney = persisted<SentMoney[]>('sent-money', [])
/** Tokens whose balance is worth a look. */
export const familiarTokens = persisted<Token[]>('tokens', [])

/** True while something was added that the last backup doesn't have. */
export const needsBackup = persisted('needs-backup', false)

type Lists = Record<'credits' | 'orders' | 'missions' | 'deals' | 'wallets' | 'tokens', unknown[]>

const lists = { credits, orders, missions, deals, wallets: freshWallets, tokens: familiarTokens } as Record<keyof Lists, Persisted<unknown[]>>

export function exportBelongings(): string {
  const contents = Object.entries(lists).map(([name, list]) => [name, list.value])
  return toText({ ...Object.fromEntries(contents), session: session.value })
}

/** Adds what is missing here. Nothing that is already in this browser gets replaced, so a second session is left out. */
export function importBelongings(text: string): { isSessionLeftOut: boolean } {
  const { session: savedSession, ...saved } = fromText(text) as Partial<Lists> & { session?: string }
  for (const [name, items] of Object.entries(saved)) {
    lists[name as keyof Lists]?.update((current) => {
      const known = new Set(current.map(identityOf))
      return [...current, ...items.filter((item) => !known.has(identityOf(item)))]
    })
  }
  if (savedSession) session.update((current) => current ?? savedSession)
  return { isSessionLeftOut: !!savedSession && session.value !== savedSession }
}

/** The one property that no two entries of a list share. */
function identityOf(item: unknown): string {
  const { message, blinded, id, address } = item as Record<string, unknown>
  return toText(message ?? blinded ?? id ?? address)
}
