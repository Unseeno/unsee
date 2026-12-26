import { parseEther, zeroAddress, type Abi, type Address, type LocalAccount } from 'viem'
import { POOL_MANAGER, SEAPORT, WETH } from '../../src/chain/addresses.ts'
import { wethAbi } from '../../src/chain/abis.ts'
import type { PoolKey } from '../../src/chain/pools.ts'
import { artifact, devAccount, type TestChain } from './chain.ts'

const PRICE_ONE = 2n ** 96n
const FULL_RANGE = 887_220
const LIQUIDITY = parseEther('1000')

const deployer = devAccount(0)
const liquidityRouter = artifact('PoolModifyLiquidityTest')

const mockToken = artifact('MockERC20', 'mocks/')
export const erc20 = mockToken.abi

/** Anybody can mint it. */
export const deployToken = (chain: TestChain, decimals = 18) => chain.deploy(mockToken, ['Token', 'TKN', decimals])

/** Launches a token with an ETH pool that starts at one ETH per token. */
export async function createPool(chain: TestChain): Promise<PoolKey> {
  const token = await deployToken(chain)
  const router = await chain.deploy(liquidityRouter, [POOL_MANAGER])
  const poolKey = { currency0: zeroAddress, currency1: token, fee: 3000, tickSpacing: 60, hooks: zeroAddress }

  await write(chain, deployer, POOL_MANAGER, artifact('PoolManager').abi, 'initialize', [poolKey, PRICE_ONE])
  await write(chain, deployer, token, erc20, 'mint', [deployer.address, LIQUIDITY * 2n])
  await write(chain, deployer, token, erc20, 'approve', [router, LIQUIDITY * 2n])
  const range = { tickLower: -FULL_RANGE, tickUpper: FULL_RANGE, liquidityDelta: LIQUIDITY, salt: `0x${'00'.repeat(32)}` }
  await write(chain, deployer, router, liquidityRouter.abi, 'modifyLiquidity', [poolKey, range, '0x'], LIQUIDITY * 2n)
  return poolKey
}

/** Gives an account WETH and lets Seaport move it, as the app asks users to do. */
export async function giveWeth(chain: TestChain, account: LocalAccount, amount: bigint): Promise<void> {
  await write(chain, account, WETH, wethAbi, 'deposit', [], amount)
  await write(chain, account, WETH, erc20, 'approve', [SEAPORT, 2n ** 256n - 1n])
}

export async function giveTokens(chain: TestChain, account: LocalAccount, token: Address, amount: bigint): Promise<void> {
  await write(chain, account, token, erc20, 'mint', [account.address, amount])
  await write(chain, account, token, erc20, 'approve', [SEAPORT, 2n ** 256n - 1n])
}

export async function balanceOf(chain: TestChain, token: Address, account: Address): Promise<bigint> {
  return (await chain.publicClient.readContract({ address: token, abi: erc20, functionName: 'balanceOf', args: [account] })) as bigint
}

export async function write(chain: TestChain, account: LocalAccount, address: Address, abi: Abi, functionName: string, args: unknown[], value?: bigint) {
  const hash = await chain.walletFor(account).writeContract({ address, abi, functionName, args, value })
  const { status } = await chain.publicClient.waitForTransactionReceipt({ hash })
  if (status !== 'success') throw new Error(`${functionName} reverted`)
}
