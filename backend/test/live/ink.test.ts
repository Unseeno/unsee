/** Read-only checks against Ink mainnet. Run with `npm run test:live`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { erc20Abi, parseEther, zeroAddress } from 'viem'
import { ETH_USD_POOL_ID, POOL_MANAGER, STABLECOINS } from '../../src/chain/addresses.ts'
import { createInkClient } from '../../src/chain/client.ts'
import { networkFeeOn } from '../../src/chain/network-fee.ts'
import { readSqrtPrice, type PoolKey } from '../../src/chain/pools.ts'
import { checkToken } from '../../src/chain/token-check.ts'
import { PriceFeed } from '../../src/credits/prices.ts'
import { openDatabase } from '../../src/db.ts'

const client = createInkClient('https://rpc-gel.inkonchain.com')
const HKT_POOL: PoolKey = {
  currency0: zeroAddress,
  currency1: '0xcf010BA185Fd6ee6027b141e2C32614D673f8258',
  fee: 0,
  tickSpacing: 60,
  hooks: '0xBD7E7815C640a67cAbD9a93A15D1f250AAeeaAc8',
}

test('a launchpad token with sandwich protection is recognised as tradable', async () => {
  const result = await checkToken(client, HKT_POOL)
  assert.equal(result.tradable, true)
  assert.ok(result.tradable && result.roundTripLossBps > 0 && result.roundTripLossBps < 1_000)
})

test('a pool that does not exist is not tradable', async () => {
  assert.deepEqual(await checkToken(client, { ...HKT_POOL, fee: 500 }), { tradable: false, failedAt: 'buy' })
})

test('the network fee covers more than the execution gas alone', async () => {
  const gas = 400_000n
  const [fee, gasPrice] = await Promise.all([networkFeeOn(client)(`0x${'12'.repeat(2_000)}`, gas), client.getGasPrice()])
  assert.ok(fee > gas * gasPrice)
  assert.ok(fee < parseEther('0.001'), `${fee} wei`)
})

test('the ETH price from the pool is plausible', async () => {
  const feed = new PriceFeed({ db: openDatabase(':memory:'), readSqrtPrice: (poolId) => readSqrtPrice(client, POOL_MANAGER, poolId), warmUpMs: 0 })
  const weiPerHundredDollars = await feed.amountFor(zeroAddress, 100_000_000)
  const dollarsPerEth = (100n * parseEther('1')) / weiPerHundredDollars!
  assert.ok(dollarsPerEth > 500n && dollarsPerEth < 50_000n, `ETH at ${dollarsPerEth} USD from pool ${ETH_USD_POOL_ID}`)
})

test('every accepted stablecoin has 6 decimals', async () => {
  for (const address of STABLECOINS) {
    assert.equal(await client.readContract({ address, abi: erc20Abi, functionName: 'decimals' }), 6)
  }
})
