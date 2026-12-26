import { isAddress, isHex, type Address, type Hex } from 'viem'
import { z } from 'zod'
import type { PoolKey } from './chain/pools.ts'

/** Field types that settings, requests and agent rules share. */
export const address = z.custom<Address>((value) => typeof value === 'string' && isAddress(value))
export const bytes = z.custom<Hex>((value) => isHex(value) && value.length > 2 && value.length % 2 === 0)
export const poolKey: z.ZodType<PoolKey> = z.strictObject({
  currency0: address,
  currency1: address,
  fee: z.int().min(0).max(2 ** 24 - 1),
  tickSpacing: z.int().min(1).max(32_767),
  hooks: address,
})
