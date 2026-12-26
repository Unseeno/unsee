import { createPublicClient, erc20Abi, formatUnits, http, isAddressEqual, zeroAddress, type Address } from 'viem'
import { ink } from 'viem/chains'
import { POOL_MANAGER } from '../../../backend/src/chain/addresses.ts'
import type { PoolKey } from '../../../backend/src/chain/pools.ts'
import { poolIdOf, priceInEth, readSqrtPrice } from '../../../backend/src/chain/pools.ts'
import { RPC_URL } from './settings.ts'
import { ETH, WETH, type Token } from './tokens.ts'

export const chain = createPublicClient({ chain: ink, transport: http(RPC_URL), batch: { multicall: true }, pollingInterval: 1_000 })

const MAX_SYMBOL_LENGTH = 12
const tokens = new Map<string, Token>([[zeroAddress, ETH], [WETH.address.toLowerCase(), WETH]])

export async function readToken(address: Address): Promise<Token> {
  const known = tokens.get(address.toLowerCase())
  if (known) return known
  const contract = { address, abi: erc20Abi } as const
  const [symbol, decimals] = await Promise.all([
    chain.readContract({ ...contract, functionName: 'symbol' }),
    chain.readContract({ ...contract, functionName: 'decimals' }),
  ])
  const token = { address, symbol: symbol.slice(0, MAX_SYMBOL_LENGTH), decimals }
  tokens.set(address.toLowerCase(), token)
  return token
}

export function readBalance(token: Address, account: Address): Promise<bigint> {
  if (isAddressEqual(token, zeroAddress)) return chain.getBalance({ address: account })
  return chain.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [account] })
}

/** Wei per whole token. */
export async function readPrice(poolKey: PoolKey, decimals: number): Promise<bigint> {
  return priceInEth(await readSqrtPrice(chain, POOL_MANAGER, poolIdOf(poolKey)), decimals)
}

/** The full amount, for filling into a field. */
export function exactAmount(amount: bigint, { decimals }: Token): string {
  return formatUnits(amount, decimals)
}

/** Unix time on Ink. Deadlines and money follow it, because the clock of a computer can be wrong. */
export async function chainTime(): Promise<number> {
  const { timestamp } = await chain.getBlock()
  return Number(timestamp)
}
