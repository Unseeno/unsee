import { computed, signal } from '@preact/signals'
import { encodeFunctionData, erc20Abi, isAddressEqual, type Address, type Hex } from 'viem'
import { wethAbi } from '../../../backend/src/chain/abis.ts'
import { familiarTokens, missions } from './belongings.ts'
import { chain, readBalance } from './chain.ts'
import { GAS_RESERVE, committed, toWrap } from './commitments.ts'
import { openServer } from './config.ts'
import { reports } from './mission-reports.ts'
import { leastTradeAt } from './order.ts'
import { allowSeaport, readAllowance } from './seaport.ts'
import { ETH, WETH, eachOnce, type Token } from './tokens.ts'
import { account as current, send } from './wallet.ts'

export interface Holding {
  token: Token
  amount: bigint
}

const latest = signal<{ owner: Address; list: Holding[] } | undefined>(undefined)
/** What the current account has. Undefined until the first look. */
export const holdings = computed(() => (latest.value?.owner === current.value ? latest.value?.list : undefined))

/** Looks up ETH, WETH, every token seen before and the one that is open. */
export async function refreshHoldings(account: Address, open?: Token): Promise<void> {
  const tokens = eachOnce([ETH, WETH, ...familiarTokens.value, ...(open ? [open] : [])])
  const amounts = await Promise.all(tokens.map(({ address }) => readBalance(address, account)))
  latest.value = { owner: account, list: tokens.map((token, index) => ({ token, amount: amounts[index]! })) }
}

const gasPrice = signal<bigint | undefined>(undefined)
/** What a trade has to be worth right now, or the engine puts it off. Undefined until the first look. */
export const leastTrade = computed(() => gasPrice.value && leastTradeAt(gasPrice.value))

export async function refreshGasPrice(): Promise<void> {
  gasPrice.value = await chain.getGasPrice()
}

/** ETH that the engine can lend to a trade. Undefined until the first look. */
export const deskFunds = signal<bigint | undefined>(undefined)

export async function refreshDeskFunds(): Promise<void> {
  deskFunds.value = await readBalance(ETH.address, openServer().operator)
}

export function balanceOf(token: Token): bigint {
  return holdingOf(token)?.amount ?? 0n
}

/** Undefined until the token has been looked up. */
export function holdingOf({ address }: Token): Holding | undefined {
  return holdings.value?.find(({ token }) => isAddressEqual(token.address, address))
}

/** How much a signed order could spend. ETH counts, because it turns into WETH on the way. */
export function spendable(token: Token): bigint {
  if (token !== WETH) return balanceOf(token)
  return balanceOf(WETH) + wrappable(balanceOf(ETH))
}

const wrappable = (ether: bigint) => (ether > GAS_RESERVE ? ether - GAS_RESERVE : 0n)

/** What waiting missions still count on. */
export const reservedOf = (token: Token, account: Address) => committed(token, account, missions.value, reports.value)

/** How much ETH a new order turns into WETH, as far as the last look at the wallet goes. */
export function wrapFor(amount: bigint, account: Address): bigint {
  return toWrap(amount, { wrapped: balanceOf(WETH), ether: wrappable(balanceOf(ETH)), committed: reservedOf(WETH, account) })
}

/** Gets a token ready for a signed order: turns ETH into WETH where it falls short, and lets Seaport move it. */
export async function makeSpendable(token: Token, amount: bigint, account: Address, step: (text: string) => void): Promise<void> {
  if (token === WETH) {
    const [wrapped, ether] = await Promise.all([readBalance(WETH.address, account), readBalance(ETH.address, account)])
    const missing = toWrap(amount, { wrapped, ether: wrappable(ether), committed: reservedOf(WETH, account) })
    if (missing > 0n) {
      step('Turning ETH into WETH')
      await wrap(missing, account)
    }
  }
  if ((await readAllowance(token.address, account)) < amount) {
    step(`Letting Seaport move ${token.symbol}`)
    await allowSeaport(token.address, account)
  }
}

async function wrap(amount: bigint, from: Address): Promise<void> {
  await send({ target: WETH.address, value: amount, data: encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }) }, { from })
}

export async function unwrap(amount: bigint): Promise<void> {
  await send({ target: WETH.address, value: 0n, data: encodeFunctionData({ abi: wethAbi, functionName: 'withdraw', args: [amount] }) })
}

const NO_DATA: Hex = '0x'

export async function transfer(token: Token, amount: bigint, to: Address, onSent: () => void): Promise<void> {
  if (token === ETH) await send({ target: to, value: amount, data: NO_DATA }, { onSent })
  else await send({ target: token.address, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) }, { onSent })
}

export function remember(token: Token): void {
  familiarTokens.update((known) => eachOnce([...known, token]))
}
