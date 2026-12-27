import { computed, signal } from '@preact/signals'
import type { Address, Hex } from 'viem'
import { blindCredits, createBearer, unblindCredits } from '../../../backend/src/client/credits.ts'
import { dailyClaimTypedData } from '../../../backend/src/credits/daily-claim.ts'
import { orderIdOf } from '../../../backend/src/credits/order-id.ts'
import { paymentCall, type Quote } from '../../../backend/src/credits/quote.ts'
import { ApiError } from './api.ts'
import { credits, needsBackup, orders, session, type Order } from './belongings.ts'
import { chainTime } from './chain.ts'
import { openServer } from './config.ts'
import { eachInTurn } from './each.ts'
import { explain, NothingMovedError, UnconfirmedError } from './explain.ts'
import { handOver, pickCredits, totalOf } from './pocket.ts'
import { refuseContractWallet, send, sign } from './wallet.ts'

const MICROS_PER_CREDIT = 10_000
const CLAIM_ATTEMPTS = 20
const CLAIM_PAUSE_MS = 1_500
/** After this long nobody is still about to confirm the payment in their wallet. */
const ABANDONED_AFTER_SECONDS = 7 * 86_400

/** What the session can still spend, or undefined while there is no session. */
export const sessionCredits = signal<number | undefined>(undefined)
export const pocketTotal = computed(() => totalOf(credits.value))

/** Prepares credits that only this browser will recognise, and asks what they cost. */
export async function quoteCredits(amount: number, payToken: Address): Promise<Order & { quote: Quote }> {
  const { api, issuerPublicKeys } = openServer()
  const secrets = await blindCredits(issuerPublicKeys, amount)
  const quote = await api.post<Omit<Quote, 'amount'> & { amount: string }>('/credits/quote', { payToken, blinded: secrets.blinded })
  return { ...secrets, quote: { ...quote, amount: BigInt(quote.amount) } }
}

export async function payFor(order: Order & { quote: Quote }, account: Address): Promise<void> {
  await refuseContractWallet(account)
  if ((await chainTime()) >= order.quote.deadline) throw new Error('This price has run out. Close this and get a new one.')
  // Without the pending secrets a payment buys nothing, so they are stored before any money moves.
  orders.update((current) => [...current.filter((other) => !isSame(order, other)), order])
  needsBackup.update(() => true)
  let isSent = false
  try {
    const { transactionHash } = await send(paymentCall(order.quote), {
      onSent: (hash) => {
        isSent = true
        notePayment(order, hash)
      },
    })
    // A wallet that speeds up a payment gives it another hash.
    notePayment(order, transactionHash)
  } catch (error) {
    // It may still arrive. The credits room keeps asking for it, so nobody has to pay again.
    if (error instanceof UnconfirmedError) return
    if (!isSent || error instanceof NothingMovedError) forgetOrder(order)
    throw error
  }
}

/** Remembers which transaction paid. Without that, the server cannot find the payment. */
export function notePayment(order: Order, paidBy: Hex | undefined): void {
  orders.update((current) => current.map((other) => (isSame(order, other) ? { ...other, paidBy } : other)))
}

/** Why credits that were paid for are not here yet. */
export const collectProblem = signal<string | undefined>(undefined)

/** Fetches the signed credits of every order. Safe to repeat after a lost connection or a reload. */
export async function collectOrders(): Promise<void> {
  try {
    await collectEach()
    collectProblem.value = undefined
  } catch (error) {
    collectProblem.value = explain(error)
    throw error
  }
}

async function collectEach(): Promise<void> {
  await eachInTurn(orders.value, async (order) => {
    if (order.claim) await collect(order, '/holders/claim', order.claim)
    else if (order.paidBy) await collect(order, '/credits/claim', { quote: order.quote, hash: order.paidBy })
    else if ((await chainTime()) > order.quote!.deadline + ABANDONED_AFTER_SECONDS) forgetOrder(order)
  })
}

/** What holding the project token earns today. */
export function readAllowance(account: Address): Promise<{ day: number; allowance: number }> {
  return openServer().api.post('/holders/status', { account })
}

export async function claimHolderCredits(account: Address, token: Address): Promise<void> {
  const { day, allowance } = await readAllowance(account)
  const secrets = await blindCredits(openServer().issuerPublicKeys, allowance)
  const signature = await sign(dailyClaimTypedData({ token, day, blinded: secrets.blinded }))
  orders.update((current) => [...current, { ...secrets, claim: { account, day, signature } }])
  await collectOrders()
}

/** Moves credits from the pocket into the session that pays for everything here. */
export async function openTab(amount: number): Promise<void> {
  const tokens = pickCredits(credits.value, amount)
  if (!tokens) throw new Error('Your credits don’t split into that amount.')
  if (!session.value) {
    // Saved first: if the answer gets lost, the balance is still ours.
    session.update((current) => current ?? createBearer())
    needsBackup.update(() => true)
  }
  const bearer = session.value!
  const redeem = (batch: typeof tokens) => openServer().api.post<void>('/sessions', { tokens: batch }, bearer)
  await handOver(tokens, redeem, (batch) => {
    const spent = new Set(batch.map(({ message }) => message))
    credits.update((current) => current.filter(({ message }) => !spent.has(message)))
  })
  await refreshSession()
}

export async function refreshSession(): Promise<void> {
  const bearer = session.value
  if (!bearer) {
    sessionCredits.value = undefined
    return
  }
  try {
    const { balanceMicros } = await openServer().api.get<{ balanceMicros: number }>('/sessions', bearer)
    sessionCredits.value = balanceMicros / MICROS_PER_CREDIT
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'UNKNOWN_SESSION') throw error
    sessionCredits.value = 0
  }
}

/** Answers that stay the same however often we ask. */
const FINAL_ANSWERS = ['WRONG_DAY', 'ALREADY_CLAIMED', 'ABOVE_ALLOWANCE', 'INVALID_SIGNATURE', 'INVALID_QUOTE']

async function collect(order: Order, path: string, proof: object): Promise<void> {
  try {
    const signatures = await askForSignatures(path, { ...proof, blinded: order.blinded })
    const signed = await unblindCredits(openServer().issuerPublicKeys, order.pending, signatures)
    credits.update((current) => {
      const known = new Set(current.map(({ message }) => message))
      return [...current, ...signed.filter(({ message }) => !known.has(message))]
    })
    needsBackup.update(() => true)
    forgetOrder(order)
  } catch (error) {
    if (error instanceof ApiError && FINAL_ANSWERS.includes(error.code)) forgetOrder(order)
    // The credits may still belong to another transaction, for example after a mistyped hash.
    if (error instanceof ApiError && error.code === 'WRONG_PAYMENT') notePayment(order, undefined)
    throw error
  }
}

/** The server waits for a few blocks before it trusts a payment. */
async function askForSignatures(path: string, body: object): Promise<Hex[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await openServer().api.post<{ signatures: Hex[] }>(path, body)).signatures
    } catch (error) {
      const isEarly = error instanceof ApiError && error.code === 'ORDER_NOT_PAID'
      if (!isEarly || attempt === CLAIM_ATTEMPTS) throw error
      await new Promise((resolve) => setTimeout(resolve, CLAIM_PAUSE_MS))
    }
  }
}

function isSame(one: Order, other: Order): boolean {
  return orderIdOf(one.blinded) === orderIdOf(other.blinded)
}

export function forgetOrder(order: Order): void {
  orders.update((current) => current.filter((other) => !isSame(order, other)))
}
