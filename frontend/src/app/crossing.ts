import { createPublicClient, type Address, type Hex } from 'viem'
import { askForQuote, depositOf, ENTRIES, shortOf, usableOf, type Entry } from './entry.ts'
import { throughNodes } from './nodes.ts'
import { sendAbroad } from './wallet.ts'

const nodes = ENTRIES.map((entry) => ({ entry, node: createPublicClient({ transport: throughNodes(entry.nodes) }) }))

export interface Arrival {
  wallet: Address
  entry: Entry
  /** What can move on, without the gas that stays behind. */
  amount: bigint
  /** What has to come on top before it can move at all. */
  short: bigint
}

/** Finds money that new wallets received on another chain. A chain that doesn't answer is looked at again next time. */
export async function lookAbroad(wallets: readonly Address[]): Promise<Arrival[]> {
  const looks = nodes.flatMap(({ entry, node }) =>
    wallets.map(async (wallet): Promise<Arrival[]> => {
      const balance = await node.getBalance({ address: wallet }).catch(() => 0n)
      const amount = usableOf(balance)
      const short = shortOf(balance)
      return amount > 0n || short > 0n ? [{ wallet, entry, amount, short }] : []
    }),
  )
  return (await Promise.all(looks)).flat()
}

/** Sends everything a wallet has on another chain to the same wallet on Ink. */
export async function carryOver({ wallet, entry }: Pick<Arrival, 'wallet' | 'entry'>): Promise<Hex | undefined> {
  const { node } = nodes.find((other) => other.entry === entry)!
  // Asked again, because another tab may have sent it a moment ago.
  const amount = usableOf(await node.getBalance({ address: wallet }))
  if (amount === 0n) return undefined
  return sendAbroad(wallet, entry.chain, entry.nodes, depositOf(entry, wallet, amount, await askForQuote(entry, amount)))
}
