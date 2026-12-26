import { createWalletClient, http, numberToHex, type EIP1193Provider, type Hex, type TypedDataDefinition } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { ink } from 'viem/chains'

/** Like a real wallet, it only shares its address after the visitor agreed once. */
const APPROVED = 'test-wallet.approved'

/**
 * Announces a wallet with a throwaway key for the local copy of Ink. Only the development server loads this file.
 * The copy shares Ink's chain id, so real wallets must stay away from it: their transactions could be replayed.
 */
export function announceTestWallet(key: Hex, rpcUrl: string): void {
  const account = privateKeyToAccount(key)
  const client = createWalletClient({ account, chain: ink, transport: http(rpcUrl) })

  async function request({ method, params = [] }: { method: string; params?: unknown[] }): Promise<unknown> {
    switch (method) {
      case 'eth_requestAccounts':
        localStorage.setItem(APPROVED, 'yes')
        return [account.address]
      case 'eth_accounts':
        return localStorage.getItem(APPROVED) ? [account.address] : []
      case 'wallet_revokePermissions':
        localStorage.removeItem(APPROVED)
        return null
      case 'eth_chainId':
        return numberToHex(ink.id)
      case 'eth_signTypedData_v4':
        return account.signTypedData(JSON.parse(params[1] as string) as TypedDataDefinition)
      case 'eth_sendTransaction': {
        const { to, data, value } = params[0] as { to: Hex; data?: Hex; value?: Hex }
        return client.sendTransaction({ to, data, value: BigInt(value ?? 0) })
      }
      default:
        return client.request({ method, params } as Parameters<typeof client.request>[0])
    }
  }

  const provider = { request, on() {}, removeListener() {} } as unknown as EIP1193Provider
  const icon = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
  const detail = Object.freeze({ info: { uuid: crypto.randomUUID(), name: 'Test wallet', icon, rdns: 'dev.unseeno.test' }, provider })
  const announce = () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }))
  addEventListener('eip6963:requestProvider', announce)
  announce()
}
