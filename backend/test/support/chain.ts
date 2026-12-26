import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, rmSync } from 'node:fs'
import {
  createPublicClient,
  createTestClient,
  custom,
  http,
  type Abi,
  type Address,
  type Hex,
  type LocalAccount,
} from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { ink } from 'viem/chains'
import { createInkClient, createInkWallet, type InkClient, type InkWallet } from '../../src/chain/client.ts'
import { createWorkspace } from './workspace.ts'

const ANVIL_MNEMONIC = 'test test test test test test test test test test test junk'

/** Anvil saves a state per block, several gigabytes in an hour if nothing stops it. */
const MAX_SAVED_STATES = 500

/** A funded anvil account. Index 0 is used for deployments. */
export function devAccount(index: number) {
  return mnemonicToAccount(ANVIL_MNEMONIC, { addressIndex: index })
}

/** Starts a local chain with Ink's chain id. */
export async function startChain(extraArguments: string[] = []) {
  const states = createWorkspace('anvil')
  const storage = ['--cache-path', states, '--max-persisted-states', String(MAX_SAVED_STATES)]
  const args = ['--port', '0', '--chain-id', String(ink.id), ...storage, ...extraArguments]
  const anvil = spawn('anvil', args, { stdio: ['ignore', 'pipe', 'inherit'] })
  const url = await listeningUrl(anvil)
  const options = { chain: ink, transport: http(url), pollingInterval: 50 } as const
  const publicClient = createInkClient(url, options.pollingInterval)
  const testClient = createTestClient({ ...options, mode: 'anvil' })
  const walletFor = (account: LocalAccount) => createInkWallet(url, account)

  async function deploy({ abi, bytecode }: ReturnType<typeof artifact>, args: unknown[] = []): Promise<Address> {
    const hash = await walletFor(devAccount(0)).deployContract({ abi, bytecode, args })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    return receipt.contractAddress!
  }

  async function stop(): Promise<void> {
    anvil.kill()
    await once(anvil, 'exit')
    rmSync(states, { recursive: true, force: true, maxRetries: 5 })
  }

  return { url, publicClient, testClient, walletFor, deploy, stop }
}

/** A client that runs `before` ahead of every RPC call, to count, delay or fail it. */
export function interceptedClient(chain: TestChain, before: (method: string) => void | Promise<void>): InkClient {
  const request = async (call: { method: string }) => {
    await before(call.method)
    return chain.publicClient.request(call as never)
  }
  return createPublicClient({ chain: ink, transport: custom({ request }), pollingInterval: 10 }) as unknown as InkClient
}

/** A wallet that runs `before` when a transaction is about to be sent, after all checks of the sender. */
export function interceptedWallet(chain: TestChain, account: LocalAccount, before: () => Promise<void>): InkWallet {
  const wallet = chain.walletFor(account)
  const sendTransaction = async (request: never) => {
    await before()
    return wallet.sendTransaction(request)
  }
  return { ...wallet, sendTransaction } as unknown as InkWallet
}

export type TestChain = Awaited<ReturnType<typeof startChain>>

/** Test contracts that Uniswap ships with its pools. */
export function artifact(contract: string, folder = ''): { abi: Abi; bytecode: Hex } {
  const path = new URL(`../../node_modules/@uniswap/v4-core/out/${folder}${contract}.sol/${contract}.json`, import.meta.url)
  const { abi, bytecode } = JSON.parse(readFileSync(path, 'utf8'))
  return { abi, bytecode: bytecode.object }
}

async function listeningUrl(anvil: ChildProcess): Promise<string> {
  let output = ''
  for await (const chunk of anvil.stdout!) {
    output += chunk
    const match = output.match(/Listening on (\S+)/)
    if (match) {
      anvil.stdout!.resume()
      return `http://${match[1]}`
    }
  }
  throw new Error(`anvil exited before listening: ${output}`)
}
