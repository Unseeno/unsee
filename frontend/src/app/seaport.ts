import { encodeFunctionData, erc20Abi, isAddressEqual, maxUint256, type Address } from 'viem'
import { SEAPORT } from '../../../backend/src/chain/addresses.ts'
import { componentsOf, seaportAbi, swapTypedData, type Swap } from '../../../backend/src/chain/seaport.ts'
import { chain } from './chain.ts'
import { account, send, sign } from './wallet.ts'

export function readCounter(offerer: Address): Promise<bigint> {
  return chain.readContract({ address: SEAPORT, abi: seaportAbi, functionName: 'getCounter', args: [offerer] })
}

export function readAllowance(token: Address, owner: Address): Promise<bigint> {
  return chain.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [owner, SEAPORT] })
}

/** Without a limit, so it happens once per token and tells nobody how much is about to be traded. */
export async function allowSeaport(token: Address): Promise<void> {
  await send({ target: token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [SEAPORT, maxUint256] }) })
}

export const signSwap = (swap: Swap) => sign(swapTypedData(swap))

/** Makes signatures worthless on the chain, whoever still has them. */
export async function cancelSwaps(swaps: Swap[]): Promise<void> {
  const [first] = swaps
  if (!first) return
  if (!account.value || !isAddressEqual(account.value, first.offerer)) throw new Error(`Only the wallet that signed this can cancel it: ${first.offerer}`)
  await send({ target: SEAPORT, value: 0n, data: encodeFunctionData({ abi: seaportAbi, functionName: 'cancel', args: [swaps.map(componentsOf)] }) })
}
