import { signal } from '@preact/signals'
import type { Address } from 'viem'
import { isTrap } from '../../../backend/src/market/trap-watch.ts'
import { inspectToken, prepareMission, sendMission } from './agent-desk.ts'
import { waitingBuys, type WaitingBuy } from './belongings.ts'
import { browserStorage } from './browser-storage.ts'
import { readBalance } from './chain.ts'
import { amountFrom, splitAmount, spreadOut, stillToSend, type Held } from './new-wallets.ts'
import { SMALL_TRADE, totalOf, type MissionDraft } from './order.ts'
import { ETH, WETH, type Token } from './tokens.ts'
import { describeMission } from './trade/mission-text.ts'
import { addFreshWallets, explain } from './wallet.ts'

/** What each wallet has received so far. */
export const received = signal<Record<Address, Held>>({})
/** Why a buy with enough money didn’t go out. It waits for a person to try again. */
export const failures = signal<Record<Address, string>>({})
/** The wallet whose buy is being signed and sent. */
export const leaving = signal<Address | undefined>(undefined)

type SignedBuy = Awaited<ReturnType<typeof prepareMission>>
/** Signed but maybe not delivered. A second try sends the same order, so it can never buy twice. */
const signed = new Map<Address, SignedBuy>()

/** Makes a wallet for every part of a buy. Nothing trades before money arrives. */
export async function waitInNewWallets(draft: MissionDraft, count: number, coin: Token, price: bigint): Promise<void> {
  const shares = splitAmount(draft.amount, count)
  const added = addFreshWallets(count).map((wallet, index): WaitingBuy => {
    const share = { ...draft, amount: shares[index]! }
    const isOneTrade = share.trigger.kind !== 'repeats' && share.trigger.kind !== 'judged'
    return { wallet, coin, draft: count > 1 && isOneTrade ? spreadOut(share) : share, sentence: describeMission(share, coin, price) }
  })
  waitingBuys.update((current) => [...added, ...current])
  // Nobody should send money to a key that a crash could still erase.
  await browserStorage.saved()
}

/** Looks for money in the new wallets and sends every buy that has enough. */
export async function sendFundedBuys(): Promise<void> {
  const waiting = waitingBuys.value
  if (waiting.length === 0) return
  received.value = Object.fromEntries(await Promise.all(waiting.map(async ({ wallet }) => [wallet, await lookInto(wallet)] as const)))
  for (const buy of waiting) {
    const held = received.value[buy.wallet]!
    if (!failures.value[buy.wallet] && stillToSend(totalOf(buy.draft), held) === 0n) await sendBuy(buy)
  }
}

/** Buys for what is there, when an exchange kept its fee or someone changed their mind. */
export async function startWithLess(buy: WaitingBuy): Promise<void> {
  const draft = { ...buy.draft, amount: amountFrom(buy.draft, await lookInto(buy.wallet)) }
  signed.delete(buy.wallet)
  await sendBuy({ ...buy, draft })
}

export async function sendBuy(buy: WaitingBuy): Promise<void> {
  const { wallet } = buy
  await navigator.locks.request('waiting-buys', { ifAvailable: true }, async (lock) => {
    if (!lock) return
    // Another tab may have sent it a moment ago.
    waitingBuys.update((current) => current)
    if (!waitingBuys.value.some((other) => other.wallet === wallet)) return
    leaving.value = wallet
    const { [wallet]: _, ...otherFailures } = failures.value
    failures.value = otherFailures
    try {
      await signAndSend(buy)
      dropBuy(wallet)
    } catch (error) {
      failures.value = { ...failures.value, [wallet]: explain(error) }
    } finally {
      leaving.value = undefined
    }
  })
}

async function signAndSend({ wallet, coin, draft }: WaitingBuy): Promise<void> {
  if (!signed.has(wallet)) {
    const target = await inspectToken(coin.address)
    if (isTrap(target.check)) throw new Error(`${coin.symbol} can no longer be sold again in our simulation, so nothing was bought.`)
    signed.set(wallet, await prepareMission(draft, target, wallet, describeMission(draft, coin, target.price), () => {}))
  }
  await sendMission(signed.get(wallet)!)
  signed.delete(wallet)
}

/** Forgets the buy. Its wallet stays, with whatever is in it. */
export function dropBuy(wallet: Address): void {
  waitingBuys.update((current) => current.filter((buy) => buy.wallet !== wallet))
}

/** Whether what arrived is worth a trade of its own. */
export const canStartWithLess = ({ draft, wallet }: WaitingBuy): boolean => {
  const held = received.value[wallet]
  return held !== undefined && amountFrom(draft, held) >= SMALL_TRADE
}

async function lookInto(wallet: Address): Promise<Held> {
  const [wrapped, ether] = await Promise.all([readBalance(WETH.address, wallet), readBalance(ETH.address, wallet)])
  return { wrapped, ether }
}
