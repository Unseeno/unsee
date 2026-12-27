import { encodeFunctionData, parseAbi, parseEther, type Address, type Hex } from 'viem'
import { base, ink, optimism, type Chain } from 'viem/chains'
import type { Call } from '../../../backend/src/chain/router.ts'
import type { Finding } from './stranger.ts'
import { WETH } from './tokens.ts'

/** A chain that more exchanges pay out on. A new wallet has the same address there, and Across carries the money over to Ink. */
export interface Entry {
  chain: Chain
  name: string
  /** Public nodes that keep the past, the most patient one first. */
  nodes: readonly string[]
  /** The Across contract that takes deposits, from the deployed-addresses.json of its makers. */
  spokePool: Address
  weth: Address
  blocksPerDay: number
}

export const ENTRIES: readonly Entry[] = [
  { chain: base, name: 'Base', nodes: ['https://base-rpc.publicnode.com', 'https://base.gateway.tenderly.co', 'https://mainnet.base.org'], spokePool: '0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64', weth: '0x4200000000000000000000000000000000000006', blocksPerDay: 43_200 },
  { chain: optimism, name: 'OP Mainnet', nodes: ['https://mainnet.optimism.io', 'https://optimism.gateway.tenderly.co'], spokePool: '0x6f26Bf09B1C792e3228e5467807a900A503c0281', weth: '0x4200000000000000000000000000000000000006', blocksPerDay: 43_200 },
]

/** Money that came in on another chain, what the Stranger Test said about it there, and the deposit that carried it over. */
export interface Crossing {
  from: string
  findings: readonly Finding[]
  deposit?: Hex
}

/** Stays behind to pay for the deposit. */
const ENTRY_GAS = parseEther('0.00002')
/** Across carries less than this only at a loss. */
const LEAST_DEPOSIT = parseEther('0.0005')
/** What people send on top, in hundredths of a percent. The usual fee is a tenth of it. */
const FEE_BUFFER = 100n
const MOST_FEE = 200n
const WHOLE = 10_000n

export const spokePoolAbi = parseAbi([
  'function depositV3(address depositor, address recipient, address inputToken, address outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, address exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityDeadline, bytes message) payable',
])

/** Answer of Across to `GET /suggested-fees`, as far as a deposit needs it. */
export interface BridgeQuote {
  outputAmount: string
  timestamp: string
  fillDeadline: string
  exclusiveRelayer: Address
  exclusivityDeadline: number
}

/** What has to arrive on another chain so that `missing` reaches Ink. */
export function amountToSend(missing: bigint): bigint {
  const total = (missing * (WHOLE + FEE_BUFFER)) / WHOLE + ENTRY_GAS
  return total > LEAST_DEPOSIT + ENTRY_GAS ? total : LEAST_DEPOSIT + ENTRY_GAS
}

/** How much of a balance can move on. */
export function usableOf(balance: bigint): bigint {
  return balance >= LEAST_DEPOSIT + ENTRY_GAS ? balance - ENTRY_GAS : 0n
}

/** How much has to come on top of a payment before the bridge can carry it. */
export function shortOf(balance: bigint): bigint {
  return balance > ENTRY_GAS && usableOf(balance) === 0n ? LEAST_DEPOSIT + ENTRY_GAS - balance : 0n
}

/** Whether the money a wallet has on a chain was tested there. After a deposit it is new money. */
export function isTestedOn({ name }: Entry, crossing: Crossing | undefined): boolean {
  return crossing?.from === name && !crossing.deposit
}

export async function askForQuote({ chain, weth }: Entry, amount: bigint): Promise<BridgeQuote> {
  const query = new URLSearchParams({
    inputToken: weth,
    outputToken: WETH.address,
    originChainId: String(chain.id),
    destinationChainId: String(ink.id),
    amount: String(amount),
  })
  const response = await fetch(`https://app.across.to/api/suggested-fees?${query}`, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined)
  if (!response?.ok) throw new Error('The bridge doesn’t answer right now. This page keeps trying.')
  return (await response.json()) as BridgeQuote
}

/** The deposit that brings ETH to the same wallet on Ink. The quote comes from a server, so nothing in it can change where the money goes. */
export function depositOf({ spokePool, weth }: Entry, wallet: Address, amount: bigint, quote: BridgeQuote): Call {
  const arriving = BigInt(quote.outputAmount)
  if (arriving > amount) throw new Error('The bridge sent a quote that can’t be right.')
  if (amount - arriving > (amount * MOST_FEE) / WHOLE) throw new Error('The bridge asks for more than 2% right now. This page keeps trying.')
  const args = [
    wallet, wallet, weth, WETH.address, amount, arriving, BigInt(ink.id), quote.exclusiveRelayer,
    Number(quote.timestamp), Number(quote.fillDeadline), quote.exclusivityDeadline, '0x' as Hex,
  ] as const
  return { target: spokePool, value: amount, data: encodeFunctionData({ abi: spokePoolAbi, functionName: 'depositV3', args }) }
}
