import { encodeAbiParameters, hexToBigInt, keccak256, zeroAddress, type Address, type Hex } from 'viem'
import { poolManagerAbi } from './abis.ts'
import type { ContractReader } from './client.ts'

/** Storage slot of `PoolManager._pools`. The first word of each pool holds its square-root price. */
const POOLS_SLOT = 6n
const SQRT_PRICE_MASK = 2n ** 160n - 1n
const Q96 = 2n ** 96n

export interface PoolKey {
  currency0: Address
  currency1: Address
  fee: number
  tickSpacing: number
  hooks: Address
}

/** ETH itself, as opposed to WETH, is always currency0. */
export const isEthPool = ({ currency0 }: PoolKey): boolean => currency0 === zeroAddress

export function poolIdOf({ currency0, currency1, fee, tickSpacing, hooks }: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'address' }, { type: 'uint24' }, { type: 'int24' }, { type: 'address' }],
      [currency0, currency1, fee, tickSpacing, hooks],
    ),
  )
}

/** Where the PoolManager keeps a pool's price. */
export const priceSlotOf = (poolId: Hex): Hex => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'uint256' }], [poolId, POOLS_SLOT]))

/** Uniswap's Q64.96 square root of the price: currency1 per currency0, both in raw units. */
export async function readSqrtPrice(client: ContractReader, poolManager: Address, poolId: Hex, blockNumber?: bigint): Promise<bigint> {
  const word = await client.readContract({
    address: poolManager,
    abi: poolManagerAbi,
    functionName: 'extsload',
    args: [priceSlotOf(poolId)],
    ...(blockNumber !== undefined && { blockNumber }),
  })
  const sqrtPrice = hexToBigInt(word) & SQRT_PRICE_MASK
  if (sqrtPrice === 0n) throw new Error('Pool is not initialized')
  return sqrtPrice
}

/** Wei per whole token in an ETH pool. */
export function priceInEth(sqrtPrice: bigint, tokenDecimals: number): bigint {
  return (10n ** BigInt(tokenDecimals) * 2n ** 192n) / sqrtPrice ** 2n
}

/** Wei for a raw token amount in an ETH pool. */
export function ethValueOf(tokenAmount: bigint, sqrtPrice: bigint): bigint {
  return (((tokenAmount * Q96) / sqrtPrice) * Q96) / sqrtPrice
}

/** Raw tokens a wei amount buys at the pool's price, before fees. */
export function tokensWorth(ethAmount: bigint, sqrtPrice: bigint): bigint {
  return (ethAmount * sqrtPrice ** 2n) / Q96 ** 2n
}
