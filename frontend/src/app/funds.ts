import { computed, signal } from '@preact/signals'
import { encodeFunctionData, erc20Abi, isAddressEqual, parseEther, type Address, type Hex } from 'viem'
import { wethAbi } from '../../../backend/src/chain/abis.ts'
import { familiarTokens } from './belongings.ts'
import { readBalance } from './chain.ts'
import { openServer } from './config.ts'
import { allowSeaport, readAllowance } from './seaport.ts'
import { ETH, WETH, type Token } from './tokens.ts'
import { account as current, send } from './wallet.ts'

export interface Holding {
  token: Token
  amount: bigint
}

/** Stays behind as ETH, to pay for transactions. */
export const GAS_RESERVE = parseEther('0.00005')

const latest = signal<{ owner: Address; list: Holding[] } | undefined>(undefined)
/** What the current account has. Undefined until the first look. */
export const holdings = computed(() => (latest.value?.owner === current.value ? latest.value?.list : undefined))

/** Looks up ETH, WETH, every token seen before and the one that is open. */
export async function refreshHoldings(account: Address, open?: Token): Promise<void> {
  const known = [ETH, WETH, ...familiarTokens.value]
  const tokens = open && !known.some(({ address }) => isAddressEqual(address, open.address)) ? [...known, open] : known
  const amounts = await Promise.all(tokens.map(({ address }) => readBalance(address, account)))
  latest.value = { owner: account, list: tokens.map((token, index) => ({ token, amount: amounts[index]! })) }
}

/** ETH that the engine can lend to a trade. Undefined until the first look. */
export const deskFunds = signal<bigint | undefined>(undefined)

export async function refreshDeskFunds(): Promise<void> {
  deskFunds.value = await readBalance(ETH.address, openServer().operator)
}

export function balanceOf({ address }: Token): bigint {
  return holdings.value?.find(({ token }) => isAddressEqual(token.address, address))?.amount ?? 0n
}

/** How much a signed order could spend. ETH counts, because it turns into WETH on the way. */
export function spendable(token: Token): bigint {
  if (token !== WETH) return balanceOf(token)
  const ether = balanceOf(ETH)
  return balanceOf(WETH) + (ether > GAS_RESERVE ? ether - GAS_RESERVE : 0n)
}

/** Gets a token ready for a signed order: turns ETH into WETH where it falls short, and lets Seaport move it. */
export async function makeSpendable(token: Token, amount: bigint, account: Address, step: (text: string) => void): Promise<void> {
  const held = await readBalance(token.address, account)
  if (token === WETH && held < amount) {
    step('Turning ETH into WETH')
    await wrap(amount - held)
  }
  if ((await readAllowance(token.address, account)) < amount) {
    step(`Letting Seaport move ${token.symbol}`)
    await allowSeaport(token.address)
  }
}

async function wrap(amount: bigint): Promise<void> {
  await send({ target: WETH.address, value: amount, data: encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }) })
}

export async function unwrap(amount: bigint): Promise<void> {
  await send({ target: WETH.address, value: 0n, data: encodeFunctionData({ abi: wethAbi, functionName: 'withdraw', args: [amount] }) })
}

const NO_DATA: Hex = '0x'

export async function transfer(token: Token, amount: bigint, to: Address): Promise<void> {
  if (token === ETH) await send({ target: to, value: amount, data: NO_DATA })
  else await send({ target: token.address, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }) })
}

export function remember(token: Token): void {
  familiarTokens.update((known) => (known.some(({ address }) => isAddressEqual(address, token.address)) ? known : [...known, token]))
}
