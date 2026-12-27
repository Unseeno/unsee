import type { Address } from 'viem'
import type { Payer } from './stranger.ts'

/** What anyone can ask a chain about its past. */
export interface Ledger {
  head(): Promise<bigint>
  etherAt(address: Address, block: bigint): Promise<bigint>
  /** WETH. */
  wrappedAt(address: Address, block: bigint): Promise<bigint>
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
const MAX_PAYMENTS = 8
const MAX_MOVES = 12

/** One payment into a wallet, `age` blocks ago. */
export interface Payment {
  amount: bigint
  age: number
}

/** Finds out who put money into a wallet, how much and when. A payer that `isUnseen` stands for payments the search didn't reach. */
export async function followMoney(ledger: Ledger, wallet: Address, blocksPerDay: number): Promise<{ payers: Payer[]; payments: Payment[] }> {
  const head = await ledger.head()
  const start = await findEmptyDay(ledger, wallet, head, MAX_DAYS * BigInt(blocksPerDay))
  if (start === undefined) return { payers: [{ isUnseen: true }], payments: [] }
  const { senders, payments, isUnclear, isUnseen } = await followPayments(ledger, wallet, start, head)

  const yesterday = head > BigInt(blocksPerDay) ? head - BigInt(blocksPerDay) : 0n
  const known = await Promise.all(
    [...senders.values()].map(async (address): Promise<Payer> => {
      const [sentEver, sentBefore] = await Promise.all([ledger.sentBy(address, head), ledger.sentBy(address, yesterday)])
      return { address, sentEver, sentToday: sentEver - sentBefore }
    }),
  )
  return { payers: [...known, ...(isUnclear ? [{}] : []), ...(isUnseen ? [{ isUnseen: true } as const] : [])], payments }
}

interface Trail {
  senders: Map<string, Address>
  payments: Payment[]
  isUnclear: boolean
  isUnseen: boolean
}

/**
 * Between two moves of its owner, the ETH of a wallet only grows. So the search goes from move to move.
 * WETH can also leave through a signed order. Some that came and went between two moves stays unseen.
 */
async function followPayments(ledger: Ledger, wallet: Address, start: bigint, head: bigint): Promise<Trail> {
  const senders = new Map<string, Address>()
  const note = (payers: readonly Address[]) => payers.forEach((payer) => senders.set(payer.toLowerCase(), payer))
  const moves = await ledger.sentBy(wallet, head)
  const payments: Payment[] = []
  if (moves > MAX_MOVES) return { senders, payments, isUnclear: false, isUnseen: true }

  let isUnclear = false
  for (let from = start, moved = 0; ; ) {
    const move = moved < moves ? await firstBlockWhere(from, head, async (block) => (await ledger.sentBy(wallet, block)) > moved) : undefined
    const end = move === undefined ? head : move - 1n
    for (const heldAt of [ledger.etherAt, ledger.wrappedAt]) {
      const total = await heldAt(wallet, end)
      for (let block = from, held = await heldAt(wallet, from); held < total; ) {
        if (payments.length === MAX_PAYMENTS) return { senders, payments, isUnclear, isUnseen: true }
        const before = held
        block = await firstBlockWhere(block, end, async (candidate) => (await heldAt(wallet, candidate)) > before)
        const [amount, payers] = await Promise.all([heldAt(wallet, block), ledger.payersIn(block, wallet)])
        payments.push({ amount: amount - before, age: Number(head - block) })
        held = amount
        isUnclear ||= payers.length === 0
        note(payers)
      }
    }
    if (move === undefined) return { senders, payments, isUnclear, isUnseen: false }
    const [movedBy, payers] = await Promise.all([ledger.sentBy(wallet, move), ledger.payersIn(move, wallet)])
    note(payers)
    from = move
    moved = movedBy
  }
}

/** A block before the wallet had anything. */
async function findEmptyDay(ledger: Ledger, wallet: Address, head: bigint, limit: bigint): Promise<bigint | undefined> {
  for (let back = FIRST_LOOK_BACK; ; back *= LOOK_BACK_GROWTH) {
    const distance = back < limit ? back : limit
    const block = head > distance ? head - distance : 0n
    const [ether, wrapped, sent] = await Promise.all([ledger.etherAt(wallet, block), ledger.wrappedAt(wallet, block), ledger.sentBy(wallet, block)])
    if (ether + wrapped === 0n && sent === 0) return block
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
