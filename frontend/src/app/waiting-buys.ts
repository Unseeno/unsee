import { signal } from '@preact/signals'
import type { Address } from 'viem'
import { isTrap } from '../../../backend/src/market/trap-watch.ts'
import { inspectToken, prepareMission, sendMission, type ReadyMission } from './agent-desk.ts'
import { waitingBuys, type WaitingBuy } from './belongings.ts'
import { browserStorage } from './browser-storage.ts'
import { readBalance } from './chain.ts'
import { amountFrom, pauseBefore, splitAmount, spreadOut, stillToSend, type Held } from './new-wallets.ts'
import { SMALL_TRADE, totalOf, type MissionDraft } from './order.ts'
import { cancelSwaps } from './seaport.ts'
import { ETH, WETH, type Token } from './tokens.ts'
import { describeMission } from './trade/mission-text.ts'
import { addFreshWallets, explain } from './wallet.ts'

/** What each wallet has received so far. */
export const received = signal<Record<Address, Held>>({})
/** Why a buy with enough money didn’t go out. It waits for a person to try again. */
export const failures = signal<Record<Address, string>>({})
/** The wallet whose buy is being signed and sent. */
export const leaving = signal<Address | undefined>(undefined)

/** Makes a wallet for every part of a buy. Nothing trades before money arrives. */
export async function waitInNewWallets(draft: MissionDraft, count: number, coin: Token, price: bigint): Promise<void> {
  const shares = splitAmount(draft.amount, count)
  const added = addFreshWallets(count).map((wallet, index): WaitingBuy => {
    const share = { ...draft, amount: shares[index]! }
    return { wallet, coin, draft: count > 1 ? spreadOut(share) : share, price, pause: pauseBefore(count) }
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
  for (const { wallet, draft, pause, leavesAt = Date.now() + pause * 1_000 } of waiting) {
    if (failures.value[wallet] || stillToSend(totalOf(draft), received.value[wallet]!) > 0n) continue
    change(wallet, { leavesAt })
    if (leavesAt <= Date.now()) await sendBuy(wallet)
  }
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
    if (!buy) return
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
  return held !== undefined && amountFrom(draft, held) >= SMALL_TRADE
}

async function lookInto(wallet: Address): Promise<Held> {
  const [wrapped, ether] = await Promise.all([readBalance(WETH.address, wallet), readBalance(ETH.address, wallet)])
  return { wrapped, ether }
}
