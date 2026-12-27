// Saves a real proof of HKT's price on Ink, so that the contract's tests run against what the chain really hands out.
import { writeFileSync } from 'node:fs'
import { toHex } from 'viem'
import { POOL_MANAGER } from '../src/chain/addresses.ts'
import { createInkClient } from '../src/chain/client.ts'
import { provePrice } from '../src/chain/past-price.ts'
import { poolIdOf, readSqrtPrice } from '../src/chain/pools.ts'
import { HKT_POOL } from '../test/support/stack.ts'

const client = createInkClient('https://rpc-gel.inkonchain.com')
const poolId = poolIdOf(HKT_POOL)
const number = (await client.getBlockNumber()) - 5n
const [{ blockNumber, ...proof }, sqrtPrice] = await Promise.all([
  provePrice(client, POOL_MANAGER, poolId, number),
  readSqrtPrice(client, POOL_MANAGER, poolId, number),
])
const fixture = { ...proof, blockNumber: Number(blockNumber), poolId, sqrtPrice: toHex(sqrtPrice, { size: 32 }) }
writeFileSync(new URL('../../contracts/test/fixtures/hkt-price.json', import.meta.url), JSON.stringify(fixture, null, 2))
console.log(`Saved the price at the end of block ${number}`)
