import { createPublicClient, createWalletClient, http, type LocalAccount } from 'viem'
import { ink } from 'viem/chains'

export function createInkClient(rpcUrl: string, pollingInterval = 1_000) {
  return createPublicClient({ chain: ink, transport: http(rpcUrl), pollingInterval })
}

export type InkClient = ReturnType<typeof createInkClient>
/** Whatever reads contracts, however it reaches the chain. */
export type ContractReader = Pick<InkClient, 'readContract'>

export function createInkWallet(rpcUrl: string, account: LocalAccount) {
  return createWalletClient({ chain: ink, transport: http(rpcUrl), account })
}

export type InkWallet = ReturnType<typeof createInkWallet>
