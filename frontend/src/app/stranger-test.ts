import type { Address } from 'viem'
import { foundAbroad, freshWallets, ownWallets, paidBy, sentMoney } from './belongings.ts'
import type { Entry } from './entry.ts'
import { ledgerOf } from './ledger.ts'
import { findPayers } from './money-trail.ts'
import { RPC_URL } from './settings.ts'
import { joinFindings, judgeMoney, judgeTransfer, type Finding } from './stranger.ts'
import { WETH } from './tokens.ts'

const BLOCKS_PER_DAY = 86_400
const SPARE_INK_NODE = 'https://rpc-qnd.inkonchain.com'
const inkLedger = ledgerOf([RPC_URL, SPARE_INK_NODE], WETH.address)

const everyWallet = (): Address[] => [...freshWallets.value.map(({ address }) => address), ...ownWallets.value]

/** Follows the money of a wallet back, as anyone could. It never goes through our server. The public nodes see which wallet is asked about, as they do for every balance. */
export async function testWallet(wallet: Address, entry?: Entry): Promise<Finding[]> {
  const payers = await (entry ? findPayers(ledgerOf(entry.nodes, entry.weth), wallet, entry.blocksPerDay) : findPayers(inkLedger, wallet, BLOCKS_PER_DAY))
  if (!payers) return [{ isTrace: false, text: 'Its first payment is too long ago for this test to look up.' }]
  const addresses = payers.flatMap(({ address }) => address ?? [])
  paidBy.update((known) => ({ ...known, [wallet]: [...new Set([...(known[wallet] ?? []), ...addresses])] }))
  const findings = judgeMoney(wallet, payers, { own: everyWallet(), paidBy: paidBy.value })
  if (!entry) return joinFindings(foundAbroad.value[wallet], findings)
  foundAbroad.update((found) => ({ ...found, [wallet]: findings }))
  return findings
}

/** What a payment out of a wallet would give away. */
export function testTransfer(from: Address, to: Address): Finding[] {
  return judgeTransfer(from, to, { own: everyWallet(), paidBy: paidBy.value, sent: sentMoney.value, now: Date.now() })
}

export function rememberTransfer(from: Address, to: Address): void {
  sentMoney.update((sent) => [...sent, { from, to, at: Date.now() }])
}
