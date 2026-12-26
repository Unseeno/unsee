import { randomBytes, randomInt } from 'node:crypto'
import { bytesToHex, encodeFunctionData, erc20Abi, parseGwei, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { SEAPORT, UNIVERSAL_ROUTER, WETH } from './addresses.ts'
import type { InkClient } from './client.ts'
import type { PoolKey } from './pools.ts'
import { routerCall, swapStep, sweepAsWethStep, sweepStep, type Call } from './router.ts'
import { encodeSettlement, swapTypedData, type Swap } from './seaport.ts'
import { receivedBy } from './token-receipts.ts'

const NO_DEADLINE = 2n ** 64n

export type TokenCheck =
  | { tradable: true; /** Pool fees, price impact and transfer taxes of buying and selling. */ roundTripLossBps: number }
  | { tradable: false; failedAt: 'buy' | 'sell' }

/**
 * Simulates buying in one block and selling in the next, because some launchpad hooks forbid both in one.
 * It trades the way missions do: an operator buys for a user, and sells through an order the user signed.
 * Both accounts, their balances and the amount are new each time and gas has its real price, so a token has
 * little to recognise the check by. A token whose owner changes its rules later still passes.
 */
export async function checkToken(client: InkClient, poolKey: PoolKey): Promise<TokenCheck> {
  const user = privateKeyToAccount(generatePrivateKey())
  const operator = bytesToHex(randomBytes(20))
  const token = poolKey.currency1
  const spent = randomGwei(500_000, 1_500_000)
  const gasPrice = await client.getGasPrice()
  const callFrom = (account: Address, { target, value, data }: Call) => ({ account, to: target, value, data, maxFeePerGas: gasPrice })

  const buyBlock = {
    blockOverrides: { baseFeePerGas: gasPrice },
    stateOverrides: [operator, user.address].map((address) => ({ address, balance: randomGwei(200_000_000, 1_500_000_000) })),
    calls: [callFrom(operator, routerCall([swapStep(poolKey, true, spent, 0n), sweepStep(token, user.address)], NO_DEADLINE, spent))],
  }
  const [bought] = await client.simulateBlocks({ blocks: [buyBlock] })
  const { status, logs = [] } = bought!.calls[0]!
  const amount = receivedBy(logs, token, user.address)
  if (status !== 'success' || amount === 0n) return { tradable: false, failedAt: 'buy' }

  const order: Swap = {
    offerer: user.address,
    settler: operator,
    gives: { token, amount },
    wants: [],
    isDivisible: false,
    deadline: NO_DEADLINE,
    counter: 0n,
    salt: bytesToHex(randomBytes(32)),
  }
  const settlement = encodeSettlement(order, await user.signTypedData(swapTypedData(order)), UNIVERSAL_ROUTER)
  const approval = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SEAPORT, amount] })
  const sellBlock = {
    blockOverrides: { baseFeePerGas: gasPrice },
    calls: [
      callFrom(user.address, { target: token, value: 0n, data: approval }),
      callFrom(operator, { target: SEAPORT, value: 0n, data: settlement }),
      callFrom(operator, routerCall([swapStep(poolKey, false, amount, 0n), sweepAsWethStep(operator)], NO_DEADLINE)),
    ],
  }
  const [, sold] = await client.simulateBlocks({ blocks: [buyBlock, sellBlock] })
  if (sold!.calls.some((call) => call.status !== 'success')) return { tradable: false, failedAt: 'sell' }
  const lost = spent - receivedBy(sold!.calls.at(-1)!.logs ?? [], WETH, operator)
  return { tradable: true, roundTripLossBps: Number((lost * 10_000n) / spent) }
}

function randomGwei(least: number, most: number): bigint {
  return parseGwei(String(randomInt(least, most)))
}
