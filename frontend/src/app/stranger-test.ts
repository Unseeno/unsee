import type { Address } from 'viem'
import { foundAbroad, freshWallets, ownWallets, paidBy, sentMoney } from './belongings.ts'
import type { Entry } from './entry.ts'
import { ledgerOf } from './ledger.ts'
import { followMoney } from './money-trail.ts'
import { RPC_URL } from './settings.ts'
import { joinFindings, judgeMoney, judgeTransfer, type Finding } from './stranger.ts'
import { WETH } from './tokens.ts'
import { judgeArrivals } from './twins.ts'

const BLOCKS_PER_DAY = 86_400
const MS_PER_DAY = 86_400_000
const SPARE_INK_NODE = 'https://rpc-qnd.inkonchain.com'
const inkLedger = ledgerOf([RPC_URL, SPARE_INK_NODE], WETH.address)

const everyWallet = (): Address[] => [...freshWallets.value.map(({ address }) => address), ...ownWallets.value]

/** Follows the money of a wallet back, as anyone could. What was found on another chain stays with it. It never goes through our server. The public nodes see which wallet is asked about, as they do for every balance. */
export async function testWallet(wallet: Address, entry?: Entry): Promise<Finding[]> {
  const blocksPerDay = entry?.blocksPerDay ?? BLOCKS_PER_DAY
  const { payers, payments } = await followMoney(entry ? ledgerOf(entry.nodes, entry.weth) : inkLedger, wallet, blocksPerDay)
  const addresses = payers.flatMap(({ address }) => address ?? [])
  paidBy.update((known) => ({ ...known, [wallet]: [...new Set([...(known[wallet] ?? []), ...addresses])] }))
  const arrivals = payments.map(({ amount, age }) => ({ amount, at: Date.now() - (age * MS_PER_DAY) / blocksPerDay }))
  const findings = [...judgeMoney(wallet, payers, { own: everyWallet(), paidBy: paidBy.value }), ...judgeArrivals(wallet, arrivals, sentMoney.value)]
  if (entry) foundAbroad.update((found) => ({ ...found, [wallet]: { ...found[wallet], [entry.name]: findings } }))
  const abroad = Object.values(foundAbroad.value[wallet] ?? {}).flat()
  return entry ? abroad : joinFindings(abroad, findings)
}

/** What a payment out of a wallet would give away. */
export function testTransfer(from: Address, to: Address, token: Address, amount: bigint): Finding[] {
  return judgeTransfer(from, to, { own: everyWallet(), paidBy: paidBy.value, sent: sentMoney.value, now: Date.now(), amount, token })
}

export function rememberTransfer(from: Address, to: Address, token: Address, amount: bigint): void {
  sentMoney.update((sent) => [...sent, { from, to, at: Date.now(), amount, token }])
}
