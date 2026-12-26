import { randomBytes, randomInt } from 'node:crypto'
import { bytesToHex, encodeFunctionData, erc20Abi, parseGwei } from 'viem'
import { SEAPORT, UNIVERSAL_ROUTER, WETH } from './addresses.ts'
import type { InkClient } from './client.ts'
import type { PoolKey } from './pools.ts'
import { routerCall, swapStep, sweepAsWethStep, sweepStep } from './router.ts'
import { receivedBy } from './token-receipts.ts'

const NO_DEADLINE = 2n ** 64n

export type TokenCheck =
  | { tradable: true; /** Pool fees, price impact and transfer taxes of buying and selling. */ roundTripLossBps: number }
  | { tradable: false; failedAt: 'buy' | 'sell' }

/**
 * Simulates buying in one block and selling in the next, because some launchpad hooks forbid both in one.
 * The tokens are sold the way missions sell them: Seaport moves them to the router.
 * The buyer, its balance and the amount are new each time and gas has its real price, so a token has little to
 * recognise the check by. A token whose owner changes its rules later still passes.
 */
export async function checkToken(client: InkClient, poolKey: PoolKey): Promise<TokenCheck> {
  const tester = bytesToHex(randomBytes(20))
  const token = poolKey.currency1
  const spent = randomGwei(500_000, 1_500_000)
  const gasPrice = await client.getGasPrice()
  const blockOverrides = { baseFeePerGas: gasPrice }
  const asCall = ({ target, value, data }: ReturnType<typeof routerCall>) => ({
    account: tester,
    to: target,
    value,
    data,
    maxFeePerGas: gasPrice,
  })
  const buyBlock = {
    blockOverrides,
    stateOverrides: [{ address: tester, balance: randomGwei(200_000_000, 1_500_000_000) }],
    calls: [asCall(routerCall([swapStep(poolKey, true, spent, 0n), sweepStep(token, tester)], NO_DEADLINE, spent))],
  }
  const [bought] = await client.simulateBlocks({ blocks: [buyBlock] })
  const { status, logs = [] } = bought!.calls[0]!
  const amount = receivedBy(logs, token, tester)
  if (status !== 'success' || amount === 0n) return { tradable: false, failedAt: 'buy' }

  const approve = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SEAPORT, amount] })
  const payRouter = encodeFunctionData({ abi: erc20Abi, functionName: 'transferFrom', args: [tester, UNIVERSAL_ROUTER, amount] })
  const sellBlock = {
    blockOverrides,
    stateOverrides: [{ address: SEAPORT, balance: randomGwei(200_000_000, 1_500_000_000) }],
    calls: [
      { account: tester, to: token, data: approve, maxFeePerGas: gasPrice },
      { account: SEAPORT, to: token, data: payRouter, maxFeePerGas: gasPrice },
      asCall(routerCall([swapStep(poolKey, false, amount, 0n), sweepAsWethStep(tester)], NO_DEADLINE)),
    ],
  }
  const [, sold] = await client.simulateBlocks({ blocks: [buyBlock, sellBlock] })
  if (sold!.calls.some((call) => call.status !== 'success')) return { tradable: false, failedAt: 'sell' }
  const lost = spent - receivedBy(sold!.calls.at(-1)!.logs ?? [], WETH, tester)
  return { tradable: true, roundTripLossBps: Number((lost * 10_000n) / spent) }
}

function randomGwei(least: number, most: number): bigint {
  return parseGwei(String(randomInt(least, most)))
}
