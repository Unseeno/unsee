import type { Address } from 'viem'
import type { Payer } from './stranger.ts'

/** What anyone can ask a chain about its past. */
export interface Ledger {
  head(): Promise<bigint>
  /** ETH and WETH together. */
  balanceAt(address: Address, block: bigint): Promise<bigint>
  /** How many transactions an address had sent by then. */
  sentBy(address: Address, block: bigint): Promise<number>
  /** Who paid an address in a block. Payments out of a contract have no sender. */
  payersIn(block: bigint, to: Address): Promise<Address[]>
}

const FIRST_LOOK_BACK = 64n
const LOOK_BACK_GROWTH = 8n
const MAX_DAYS = 60n
/** Questions asked at the same time while a search narrows down. */
const PROBES = 8n
/** Later payments of a much-used wallet no longer say who filled it. */
const MAX_PAYMENTS = 6

/** Finds out who filled a wallet before it did anything. Undefined when that is too long ago to look up. */
export async function findPayers(ledger: Ledger, wallet: Address, blocksPerDay: number): Promise<Payer[] | undefined> {
  const head = await ledger.head()
  const start = await findEmptyDay(ledger, wallet, head, MAX_DAYS * BigInt(blocksPerDay))
  if (start === undefined) return undefined
  // Up to its first move, what a wallet holds only grows.
  const hasMoved = (await ledger.sentBy(wallet, head)) > 0
  const end = hasMoved ? (await firstBlockWhere(start, head, async (block) => (await ledger.sentBy(wallet, block)) > 0)) - 1n : head
  const total = await ledger.balanceAt(wallet, end)

  const addresses = new Map<string, Address>()
  let isUnclear = false
  for (let block = start, held = 0n, payments = 0; held < total && payments < MAX_PAYMENTS; payments++) {
    const before = held
    block = await firstBlockWhere(block, end, async (candidate) => (await ledger.balanceAt(wallet, candidate)) > before)
    const [amount, payers] = await Promise.all([ledger.balanceAt(wallet, block), ledger.payersIn(block, wallet)])
    held = amount
    isUnclear ||= payers.length === 0
    for (const payer of payers) addresses.set(payer.toLowerCase(), payer)
  }

  const yesterday = head > BigInt(blocksPerDay) ? head - BigInt(blocksPerDay) : 0n
  const known = await Promise.all(
    [...addresses.values()].map(async (address): Promise<Payer> => {
      const [sentEver, sentBefore] = await Promise.all([ledger.sentBy(address, head), ledger.sentBy(address, yesterday)])
      return { address, sentEver, sentToday: sentEver - sentBefore }
    }),
  )
  return isUnclear ? [...known, {}] : known
}

/** A block before the wallet had anything. */
async function findEmptyDay(ledger: Ledger, wallet: Address, head: bigint, limit: bigint): Promise<bigint | undefined> {
  for (let back = FIRST_LOOK_BACK; ; back *= LOOK_BACK_GROWTH) {
    const distance = back < limit ? back : limit
    const block = head > distance ? head - distance : 0n
    const [balance, sent] = await Promise.all([ledger.balanceAt(wallet, block), ledger.sentBy(wallet, block)])
    if (balance === 0n && sent === 0) return block
    if (distance === limit || block === 0n) return undefined
  }
}

/** Expects `isTrue` to be false at `low`, true at `high`, and to change once in between. */
async function firstBlockWhere(low: bigint, high: bigint, isTrue: (block: bigint) => Promise<boolean>): Promise<bigint> {
  while (high - low > 1n) {
    const step = (high - low + PROBES) / (PROBES + 1n)
    const probes: bigint[] = []
    for (let block = low + step; block < high; block += step) probes.push(block)
    const answers = await Promise.all(probes.map(isTrue))
    const hit = answers.indexOf(true)
    if (hit === -1) low = probes.at(-1)!
    else {
      high = probes[hit]!
      if (hit > 0) low = probes[hit - 1]!
    }
  }
  return high
}
