import type { Address } from 'viem'
import type { Finding, SentMoney } from './stranger.ts'
import { ETH, WETH } from './tokens.ts'
import { plural } from './units.ts'

/** Exchanges keep a fee, so an amount that comes back is a little smaller. In percent. */
const CLOSENESS = 3n
const HOUR = 3_600_000
/** For this long, few enough payments lie in between to tell two of them apart from the rest. */
const RISKY_FOR = 24 * HOUR

/** Money that came into a wallet, at a Unix time in milliseconds. */
export interface Arrival {
  amount: bigint
  at: number
}

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const assetOf = (token: Address) => (isSame(token, WETH.address) ? ETH.address : token)

function isClose(a: bigint, b: bigint): boolean {
  const [less, more] = a < b ? [a, b] : [b, a]
  return (more - less) * 100n <= more * CLOSENESS
}

/** A payment out of another wallet that looks like this one, up to a day before it. */
export function findTwin(wallet: Address, token: Address, { amount, at }: Arrival, sent: readonly SentMoney[]): SentMoney | undefined {
  return sent.find((other) => {
    if (isSame(other.from, wallet) || other.amount === undefined || other.token === undefined) return false
    const age = at - other.at
    return age >= 0 && age < RISKY_FOR && isSame(assetOf(other.token), assetOf(token)) && isClose(amount, other.amount)
  })
}

export const hoursLeft = ({ at }: SentMoney, now: number): string => plural(Math.ceil((at + RISKY_FOR - now) / HOUR), 'hour')

/** Finds money that left one wallet and came back into this one, as it does on the way through an exchange. */
export function judgeArrivals(wallet: Address, arrivals: readonly Arrival[], sent: readonly SentMoney[]): Finding[] {
  const twin = arrivals.map((arrival) => findTwin(wallet, ETH.address, arrival, sent)).find(Boolean)
  if (!twin) return []
  return [{ isTrace: true, text: `Your wallet ${twin.from} sent out nearly the same amount less than a day before it came in here. Whoever compares amounts and times can join the two.` }]
}

/** What to tell someone who is about to fill a wallet with this much ETH. */
export function warnAboutAmount(wallet: Address, amount: bigint, sent: readonly SentMoney[], now: number): string | undefined {
  const twin = findTwin(wallet, ETH.address, { amount, at: now }, sent)
  return twin && `Another of your wallets sent out nearly this amount today, and a stranger could match the two. Wait ${hoursLeft(twin, now)}, or make a buy of a clearly different size.`
}
