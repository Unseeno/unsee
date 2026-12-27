import { computed, signal } from '@preact/signals'
import { BaseError, type Address } from 'viem'
import { isTrap } from '../../../backend/src/market/trap-watch.ts'
import { inspectToken, prepareMission, sendMission, type ReadyMission } from './agent-desk.ts'
import { waitingBuys, type WaitingBuy } from './belongings.ts'
import { browserStorage } from './browser-storage.ts'
import { exactAmount, readBalance } from './chain.ts'
import { carryOver, lookAbroad, type Arrival } from './crossing.ts'
import { isTestedOn } from './entry.ts'
import { explain } from './explain.ts'
import { leastTrade } from './funds.ts'
import { amountFrom, departureOf, momentsFor, pauseUntil, splitAmount, spreadOut, stillToSend, type Held } from './new-wallets.ts'
import { totalOf, type MissionDraft } from './order.ts'
import { cancelSwaps } from './seaport.ts'
import { testWallet } from './stranger-test.ts'
import { isHeld, needsTest } from './stranger.ts'
import { ETH, WETH, type Token } from './tokens.ts'
import { describeMission } from './trade/mission-text.ts'
import { addFreshWallets } from './wallet.ts'

const SECONDS_BETWEEN_LOOKS = 5
/** The public nodes of other chains are asked less often. */
const SECONDS_BETWEEN_LOOKS_ABROAD = 15

/** What each wallet has received so far. */
export const received = signal<Record<Address, Held>>({})
/** Why a buy with enough money didn’t go out. It waits for a person to try again. */
export const failures = signal<Record<Address, string>>({})
/** Why money on another chain hasn’t moved on yet. It is tried again without anyone asking. */
export const crossingProblems = signal<Record<Address, string>>({})
/** Whether a buy can't go on without its owner. */
export const needsDecision = computed(() => waitingBuys.value.some((buy) => isHeld(buy) || failures.value[buy.wallet] || crossingProblems.value[buy.wallet]))
/** The wallet whose buy is being signed and sent. */
export const leaving = signal<Address | undefined>(undefined)

/** Makes a wallet for every part of a buy. Nothing trades before money arrives. */
export async function waitInNewWallets(draft: MissionDraft, count: number, coin: Token, price: bigint): Promise<void> {
  const shares = splitAmount(draft.amount, count)
  const moments = momentsFor(count)
  const added = addFreshWallets(count).map((wallet, index): WaitingBuy => {
    const share = { ...draft, amount: shares[index]! }
    const moment = moments[index]!
    return { wallet, coin, draft: count > 1 ? spreadOut(share, moment) : share, price, pause: pauseUntil(moment) }
  })
  waitingBuys.update((current) => [...added, ...current])
  // Nobody should send money to a key that a crash could still erase.
  await browserStorage.saved()
}

/** Looks for money in the new wallets, and sends every buy that has enough and has let its pause pass. */
export async function sendFundedBuys(): Promise<void> {
  const waiting = waitingBuys.value
  if (waiting.length === 0) return
  received.value = Object.fromEntries(await Promise.all(waiting.map(async ({ wallet }) => [wallet, await lookInto(wallet)] as const)))
  await bringMoneyOver(waiting.filter(({ wallet, draft }) => stillToSend(totalOf(draft), received.value[wallet]!) > 0n))
  for (const buy of waiting) {
    const { wallet, draft } = buy
    if (failures.value[wallet] || stillToSend(totalOf(draft), received.value[wallet]!) > 0n) continue
    // Without a pause it leaves now, and that tests it.
    const examined = buy.findings || buy.pause === 0 ? buy : await examine(buy)
    if (!examined || isHeld(examined)) continue
    const leavesAt = departureOf(buy, Date.now())
    change(wallet, { leavesAt })
    if (leavesAt <= Date.now()) await sendBuy(wallet)
  }
}

let lastLookAbroad = 0

/** Carries money that arrived on another chain to Ink. Money that a stranger could trace stays there until its owner decides. */
async function bringMoneyOver(buys: readonly WaitingBuy[]): Promise<void> {
  if (buys.length === 0 || Date.now() - lastLookAbroad < SECONDS_BETWEEN_LOOKS_ABROAD * 1_000) return
  lastLookAbroad = Date.now()
  const arrivals = await lookAbroad(buys.map(({ wallet }) => wallet))
  // Another tab may have carried it, and then its problem is over here as well.
  crossingProblems.value = Object.fromEntries(arrivals.map(({ wallet }) => [wallet, crossingProblems.value[wallet] ?? '']))
  if (arrivals.length === 0) return
  await navigator.locks.request('crossings', { ifAvailable: true }, async (lock) => {
    if (!lock) return
    for (const arrival of arrivals) await bringOver(arrival)
  })
}

async function bringOver(arrival: Arrival): Promise<void> {
  const { wallet, entry, short } = arrival
  if (short > 0n) {
    report(wallet, `The money on ${entry.name} is too little to carry over. Send at least ${exactAmount(short, ETH)} ETH more there.`)
    return
  }
  // Another tab may have tested or carried it a moment ago.
  waitingBuys.update((current) => current)
  const buy = waitingBuys.value.find((other) => other.wallet === wallet)
  if (!buy) return
  try {
    const isSettled = isTestedOn(entry, buy.crossing) && !needsTest({ ...buy.crossing, isAccepted: buy.isAccepted })
    const crossing = isSettled ? buy.crossing! : { from: entry.name, findings: await testWallet(wallet, entry) }
    change(wallet, { crossing })
    if (!isHeld({ crossing, isAccepted: buy.isAccepted })) {
      const deposit = await carryOver(arrival)
      if (deposit) change(wallet, { crossing: { ...crossing, deposit } })
    }
    report(wallet, '')
  } catch (error) {
    report(wallet, error instanceof BaseError ? `Carrying it over from ${entry.name} hasn’t worked yet. This page keeps trying.` : explain(error))
  }
}

function report(wallet: Address, problem: string): void {
  crossingProblems.value = { ...crossingProblems.value, [wallet]: problem }
}

/** Runs the Stranger Test on the money of a buy. Undefined when the node didn’t answer, and then the next look asks again. */
async function examine(buy: WaitingBuy): Promise<WaitingBuy | undefined> {
  if (buy.ready || !needsTest(buy)) return buy
  try {
    const findings = await testWallet(buy.wallet)
    change(buy.wallet, { findings })
    return { ...buy, findings }
  } catch {
    return undefined
  }
}

/** Buys although a stranger could trace the money. */
export async function acceptTraces({ wallet }: WaitingBuy): Promise<void> {
  change(wallet, { isAccepted: true })
  lastLookAbroad = 0
  await sendFundedBuys()
}

/** Goes on while the tab is in the background, because that is where it is while someone visits their exchange. */
export function watchWaitingBuys(): () => void {
  let isRunning = false
  const look = async () => {
    if (isRunning) return
    isRunning = true
    await sendFundedBuys().catch(() => {})
    isRunning = false
  }
  void look()
  const timer = setInterval(look, SECONDS_BETWEEN_LOOKS * 1_000)
  return () => clearInterval(timer)
}

/** Buys for what is there, when an exchange kept its fee or someone changed their mind. */
export async function settleForLess({ wallet, draft }: WaitingBuy): Promise<void> {
  change(wallet, { draft: { ...draft, amount: amountFrom(draft, await lookInto(wallet)) } })
  await sendFundedBuys()
}

/** Signs a buy, or takes the order that was signed before, and sends it. */
export async function sendBuy(wallet: Address): Promise<void> {
  await navigator.locks.request('waiting-buys', { ifAvailable: true }, async (lock) => {
    if (!lock) return
    // Another tab may have sent it a moment ago.
    waitingBuys.update((current) => current)
    const buy = waitingBuys.value.find((other) => other.wallet === wallet)
    const examined = buy && (await examine(buy))
    if (!examined || isHeld(examined)) return
    leaving.value = wallet
    const { [wallet]: _, ...otherFailures } = failures.value
    failures.value = otherFailures
    try {
      const ready = buy.ready ?? (await prepare(buy))
      change(wallet, { ready })
      await browserStorage.saved()
      await sendMission(ready)
      forget(wallet)
    } catch (error) {
      failures.value = { ...failures.value, [wallet]: explain(error) }
    } finally {
      leaving.value = undefined
    }
  })
}

async function prepare({ wallet, coin, draft }: WaitingBuy): Promise<ReadyMission> {
  const target = await inspectToken(coin.address)
  if (isTrap(target.check)) throw new Error(`${coin.symbol} can no longer be sold again in our simulation, so nothing was bought.`)
  return prepareMission(draft, target, wallet, describeMission(draft, coin, target.price), () => {})
}

/** Drops a buy. Its wallet stays, with whatever is in it. An order that may have been delivered is made worthless first. */
export async function dropBuy({ wallet, ready }: WaitingBuy): Promise<void> {
  if (ready) await cancelSwaps(ready.mission.swaps)
  forget(wallet)
}

function forget(wallet: Address): void {
  waitingBuys.update((current) => current.filter((buy) => buy.wallet !== wallet))
}

function change(wallet: Address, part: Partial<WaitingBuy>): void {
  waitingBuys.update((current) => current.map((buy) => (buy.wallet === wallet ? { ...buy, ...part } : buy)))
}

/** Whether what arrived is worth a trade of its own. */
export function isWorthBuying({ draft, wallet }: WaitingBuy): boolean {
  const held = received.value[wallet]
  return held !== undefined && amountFrom(draft, held) >= (leastTrade.value ?? 0n)
}

async function lookInto(wallet: Address): Promise<Held> {
  const [wrapped, ether] = await Promise.all([readBalance(WETH.address, wallet), readBalance(ETH.address, wallet)])
  return { wrapped, ether }
}
