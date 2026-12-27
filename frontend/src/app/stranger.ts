import type { Address } from 'viem'
import { findTwin, hoursLeft } from './twins.ts'

/** Someone who put money into a wallet. Without an address it came out of a contract, such as a bridge, or the search didn’t reach it. */
export type Payer = { address: Address; sentToday: number; sentEver: number; isUnseen?: undefined } | { address?: undefined; isUnseen?: true }

/** Money that left one of the visitor's wallets through this app. */
export interface SentMoney {
  from: Address
  to: Address
  /** Unix time in milliseconds. */
  at: number
  /** Missing in payments from before the app remembered it. */
  amount?: bigint
  token?: Address
}

/** What the app knows and a stranger would love to. */
interface Secrets {
  /** Every wallet the visitor uses here. */
  own: readonly Address[]
  /** Who filled each of them, as far as it was looked up. */
  paidBy: Readonly<Record<Address, readonly Address[]>>
}

export interface Finding {
  /** True when a stranger can follow it to another wallet or a person. */
  isTrace: boolean
  text: string
  /** The payment came out of a contract, so its sender is unknown. */
  isUnclear?: true
}

/** Senders above either number serve many people, as exchanges do. */
const BUSY_TODAY = 200
const BUSY_EVER = 10_000
/** Below this many payments a day, amount and time alone can point at someone. */
const CROWD_TODAY = 50
const HOUR = 3_600_000

const isSame = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase()
const includes = (list: readonly Address[], address: Address) => list.some((other) => isSame(other, address))

/** Looks at where the money of a wallet came from, the way someone would who wants to know whose it is. */
export function judgeMoney(wallet: Address, payers: readonly Payer[], { own, paidBy }: Secrets): Finding[] {
  return payers.flatMap((payer): Finding[] => {
    if (payer.isUnseen) return [{ isTrace: true, text: 'It has more payments, or older ones, than this test can follow. Any of them could lead to you.' }]
    if (!payer.address) return [{ isTrace: false, isUnclear: true, text: 'Some of the money came out of a contract, such as a bridge. This test can’t see who started that payment.' }]
    const { address, sentToday, sentEver } = payer
    if (includes(own, address)) return [{ isTrace: true, text: `One of your own wallets paid it: ${address}. Anyone who knows that one now knows this one.` }]
    if (sentToday >= BUSY_TODAY || sentEver >= BUSY_EVER) {
      const crowd = sentToday >= CROWD_TODAY ? 'Yours is one of them.' : 'It serves many people, but there were few others to hide among that day.'
      return [{ isTrace: false, text: `It was paid by ${address}, which sent ${count(sentToday)} on the last day. ${crowd}` }]
    }
    const siblings = Object.entries(paidBy).filter(([other, senders]) => !isSame(other as Address, wallet) && includes(senders, address))
    return [
      { isTrace: true, text: `It was paid by ${address}, which sent only ${count(sentToday)} on the last day. That looks like a person, not an exchange.` },
      ...(siblings.length > 0 ? [{ isTrace: true, text: 'The same address paid another of your wallets, so the two belong together.' }] : []),
    ]
  })
}

interface PlannedPayment {
  amount: bigint
  token: Address
  /** Everything the visitor's wallets sent out before. */
  sent: readonly SentMoney[]
  now: number
}

/** Looks at a payment before it is made. */
export function judgeTransfer(from: Address, to: Address, { own, paidBy, sent, now, amount, token }: Secrets & PlannedPayment): Finding[] {
  if (includes(own, to)) return [{ isTrace: true, text: 'That address is one of your own wallets here. The payment ties the two together for good.' }]
  const findings: Finding[] = []
  const senders = Object.entries(paidBy).find(([wallet]) => isSame(wallet as Address, from))?.[1] ?? []
  if (includes(senders, to)) {
    findings.push({ isTrace: true, text: 'That address filled this wallet. If it belongs to an exchange, your money won’t be credited there: ask the exchange for a deposit address.' })
  }
  const others = sent.filter((payment) => !isSame(payment.from, from))
  if (others.some((payment) => isSame(payment.to, to))) {
    findings.push({ isTrace: true, text: 'Another of your wallets has sent money to that address, so the two would belong together. Ask for a new deposit address.' })
  }
  const twin = findTwin(from, token, { amount, at: now }, sent)
  if (twin) {
    findings.push({ isTrace: true, text: `Another of your wallets sent out nearly the same amount less than a day ago, and a stranger could match the two. Send a clearly different amount, or wait ${hoursLeft(twin, now)}.` })
  } else if (others.some(({ at }) => now - at < HOUR)) {
    findings.push({ isTrace: false, text: 'Another of your wallets sent money out within the last hour. Wallets that empty together look like one person, so wait a while.' })
  }
  return findings
}

function count(transactions: number): string {
  return transactions === 1 ? '1 transaction' : `${transactions.toLocaleString('en-US')} transactions`
}

/** What is known about the money of a waiting buy so far. */
export interface Examined {
  findings?: readonly Finding[]
  /** Set when the money came in on another chain first. */
  crossing?: { findings: readonly Finding[] }
  isAccepted?: boolean
}

/** Whether a buy waits until its owner has read what gives them away. */
export function isHeld({ findings, crossing, isAccepted }: Examined): boolean {
  return !isAccepted && hasTrace({ findings, crossing })
}

function hasTrace({ findings, crossing }: Examined): boolean {
  return !!(findings ?? crossing?.findings)?.some(({ isTrace }) => isTrace)
}

/** What the card of a tested buy says about it. */
export function verdict(buy: Examined): string {
  if (isHeld(buy)) return 'The buy is on hold, because a stranger could trace this wallet:'
  return hasTrace(buy) ? 'You chose to buy, although a stranger could trace this wallet.' : 'Stranger Test passed.'
}

/** Whether the money has to be looked at before it moves. An earlier look doesn't cover what came in since. */
export function needsTest({ findings, isAccepted }: Examined): boolean {
  return !findings || (!isAccepted && !isHeld({ findings }))
}

/** On Ink the bridge is the sender. The chain where the money came in says who it really was. */
export function joinFindings(abroad: readonly Finding[], here: readonly Finding[]): Finding[] {
  return abroad.length > 0 ? [...abroad, ...here.filter(({ isUnclear }) => !isUnclear)] : [...here]
}
