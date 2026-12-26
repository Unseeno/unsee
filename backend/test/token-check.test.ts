import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zeroAddress, type Address } from 'viem'
import type { InkClient } from '../src/chain/client.ts'
import { checkToken } from '../src/chain/token-check.ts'
import { startChain } from './support/chain.ts'
import { installInkContracts } from './support/ink-contracts.ts'
import { createPool } from './support/market.ts'

type SimulatedBlock = {
  blockOverrides: { baseFeePerGas: bigint }
  stateOverrides: { balance: bigint }[]
  calls: { account: Address; value: bigint; maxFeePerGas: bigint }[]
}

test('no two checks look alike, and they pay for gas like a real trade', async () => {
  const seen: SimulatedBlock[] = []
  const client = {
    getGasPrice: async () => 2_000_000n,
    simulateBlocks: async ({ blocks }: { blocks: SimulatedBlock[] }) => {
      seen.push(...blocks)
      return [{ calls: [{ status: 'success' }, { status: 'failure' }] }, { calls: [] }]
    },
  } as unknown as InkClient

  const poolKey = { currency0: zeroAddress, currency1: zeroAddress, fee: 0, tickSpacing: 60, hooks: zeroAddress }
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await checkToken(client, poolKey), { tradable: false, failedAt: 'buy' })
  }
  const [first, second] = seen.map(({ calls, stateOverrides }) => ({ ...calls[0]!, balance: stateOverrides[0]!.balance }))
  assert.notEqual(first!.account, second!.account)
  assert.notEqual(first!.value, second!.value)
  assert.notEqual(first!.balance, second!.balance)
  for (const { blockOverrides, calls } of seen) {
    assert.equal(blockOverrides.baseFeePerGas, 2_000_000n)
    assert.equal(calls[0]!.maxFeePerGas, 2_000_000n)
  }
})

test('tells coins that can be sold again from traps', async (context) => {
  const chain = await startChain()
  context.after(() => chain.stop())
  await installInkContracts(chain)
  const poolKey = await createPool(chain)
  const fair = await checkToken(chain.publicClient, poolKey)
  // Two pool fees of 0.3%.
  assert.ok(fair.tradable && fair.roundTripLossBps >= 59 && fair.roundTripLossBps <= 61, JSON.stringify(fair))

  await chain.testClient.setCode({ address: poolKey.currency1, bytecode: '0x5f5ffd' })
  assert.deepEqual(await checkToken(chain.publicClient, poolKey), { tradable: false, failedAt: 'buy' })
})
