// Trades behind the price gate on Ink itself, in a simulation: the gate is created, used and forgotten within one call.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { concat, encodeDeployData, encodeFunctionData, erc20Abi, getContractAddress, parseEther, toFunctionSelector, zeroHash, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { composeMission, guard, type Condition, type MissionDraft } from '../../../frontend/src/app/order.ts'
import { MAX_TRADE_GAS } from '../../src/agent/operator.ts'
import { poolTradeCalls } from '../../src/agent/trade-calls.ts'
import { batchAccountAbi, wethAbi } from '../../src/chain/abis.ts'
import { BATCH_ACCOUNT, POOL_MANAGER, SEAPORT, WETH } from '../../src/chain/addresses.ts'
import { toSwap, type AgentOrder } from '../../src/chain/agent-order.ts'
import { createInkClient } from '../../src/chain/client.ts'
import { provePrice } from '../../src/chain/past-price.ts'
import { poolIdOf, priceInEth, readSqrtPrice } from '../../src/chain/pools.ts'
import { encodeEvidence } from '../../src/chain/price-gate.ts'
import { swapTypedData } from '../../src/chain/seaport.ts'
import { buildPriceGate } from '../support/price-gate.ts'
import { HKT, HKT_POOL } from '../support/stack.ts'

const DECIMALS = 18
const DRAFT = { tolerancePercent: 20, runs: 1, everyHours: 0, tableMinutes: 0, days: 7 } satisfies Partial<MissionDraft>
const client = createInkClient('https://rpc-gel.inkonchain.com')
const user = privateKeyToAccount(generatePrivateKey())
const operator = privateKeyToAccount(generatePrivateKey())
const deployer = privateKeyToAccount(generatePrivateKey())
const gate = getContractAddress({ from: deployer.address, nonce: 0n })
const desk = { operator: operator.address, treasury: deployer.address, feeBps: 50 }
const creation = encodeDeployData(buildPriceGate(operator.address))

/** Buys or sells at a price that lies `percent` above or below the current one, whatever our engine would think of it. */
async function trade(side: 'buy' | 'sell', kind: 'falls' | 'rises', percent: number) {
  const poolId = poolIdOf(HKT_POOL)
  const { number, timestamp } = await client.getBlock()
  const proven = number - 1n
  const price = priceInEth(await readSqrtPrice(client, POOL_MANAGER, poolId, proven), DECIMALS)
  const market = { account: user.address, poolKey: HKT_POOL, price, decimals: DECIMALS, counter: 0n, now: Number(timestamp) }

  const trigger: Condition = { kind, price: (price * BigInt(100 + percent)) / 100n }
  const amount = side === 'buy' ? parseEther('0.001') : parseEther('100')
  const mission = composeMission({ ...DRAFT, side, amount, trigger }, market, zeroHash)
  const { order } = guard(mission, { address: gate, afterBlock: proven - 1n, afterOrder: zeroHash }, DECIMALS)
  const evidence = encodeEvidence(order.gate!, poolId, await provePrice(client, POOL_MANAGER, poolId, proven))

  // The seller buys some coins first, in a block of its own: HKT's pool refuses both in the same one.
  const stock = composeMission({ ...DRAFT, side: 'buy', amount: parseEther('0.005'), trigger: { kind: 'now' } }, market, zeroHash).order

  const [first, second] = await client.simulateBlocks({
    blocks: [
      {
        calls: [
          { account: deployer.address, data: creation, to: null },
          { account: user.address, to: WETH, value: parseEther('0.01'), data: encodeFunctionData({ abi: wethAbi, functionName: 'deposit' }) },
          approve(WETH),
          await settle(stock),
        ],
        stateOverrides: [
          { address: user.address, balance: parseEther('1') },
          { address: deployer.address, balance: parseEther('1') },
          { address: operator.address, balance: parseEther('1'), code: concat(['0xef0100', BATCH_ACCOUNT]) },
        ],
      },
      { calls: [approve(HKT), await settle(order, evidence)] },
    ],
  })
  assert.deepEqual([...first!.calls, second!.calls[0]!].map(({ status }) => status), Array(5).fill('success'), 'the preparation works')
  return second!.calls[1]!
}

function approve(token: Address) {
  return { account: user.address, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SEAPORT, parseEther('1000000')] }) }
}

/** The engine's own transaction for an order that the user signed. */
async function settle(order: AgentOrder, evidence?: Hex) {
  const signature = await user.signTypedData(swapTypedData(toSwap(order, operator.address)))
  const calls = poolTradeCalls({ order, signature, units: order.units, evidence }, { relayFee: 0n, minAmountOut: order.minAmountOut }, desk)
  return { account: operator.address, to: operator.address, data: encodeFunctionData({ abi: batchAccountAbi, functionName: 'executeBatch', args: [calls] }) }
}

const PRICE_NOT_REACHED = toFunctionSelector('PriceNotReached(uint160)').slice(2)

for (const side of ['buy', 'sell'] as const) {
  test(`a ${side} trades with HKT's pool once its price was reached`, async () => {
    const { status, gasUsed } = await trade(side, 'falls', 1)
    assert.equal(status, 'success')
    assert.ok(gasUsed < MAX_TRADE_GAS, `${gasUsed} gas fits`)
  })

  test(`a ${side} is refused while its price wasn't reached`, async () => {
    const { status, data } = await trade(side, 'falls', -1)
    assert.equal(status, 'failure')
    assert.ok(data?.includes(PRICE_NOT_REACHED))
  })
}
