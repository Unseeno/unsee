import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createPublicClient, http, parseEther, zeroAddress, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAddress } from 'viem/accounts'
import { ink } from 'viem/chains'
import type { PoolKey } from '../../src/chain/pools.ts'
import { checkToken } from '../../src/chain/token-check.ts'
import { startChain } from './chain.ts'
import { deployPriceGate } from './price-gate.ts'
import { createWorkspace } from './workspace.ts'

const BACKEND = join(import.meta.dirname, '..', '..')

/** A real launchpad token on Ink. It stands in for the project token, which has not launched yet. */
export const HKT: Address = '0xcf010BA185Fd6ee6027b141e2C32614D673f8258'
export const HKT_POOL: PoolKey = {
  currency0: zeroAddress,
  currency1: HKT,
  fee: 0,
  tickSpacing: 60,
  hooks: '0xBD7E7815C640a67cAbD9a93A15D1f250AAeeaAc8',
}

interface StackOptions {
  origin: string
  /** Any free port by default. */
  port?: number
  /** Receives 5 ETH each. */
  funded: Address[]
  /** Also deploys the draft contract that enforces price conditions. */
  hasPriceGate?: boolean
}

/** Starts both server processes on a local copy of Ink mainnet. */
export async function startStack({ origin, port = 0, funded, hasPriceGate = false }: StackOptions) {
  // Without the last flag anvil quotes 1 gwei, about 500 times what gas costs on Ink.
  const chain = await startChain(['--fork-url', 'https://rpc-gel.inkonchain.com', '--block-time', '1', '--disable-min-priority-fee'])
  const directory = createWorkspace('stack')
  const processes: ChildProcess[] = []

  async function stop(): Promise<void> {
    for (const process of processes) process.kill()
    await chain.stop()
    await sleep(500)
    rmSync(directory, { recursive: true, force: true })
  }

  try {
    const keys = generateKeys(join(directory, 'secrets'))
    // The copy loads pool data from Ink on first use, one slot at a time. That can outlast the server's RPC timeout.
    const patientClient = createPublicClient({ chain: ink, transport: http(chain.url, { timeout: 90_000 }) })
    await checkToken(patientClient, HKT_POOL)
    for (const address of [...funded, keys.OPERATOR_ADDRESS as Address]) await chain.testClient.setBalance({ address, value: parseEther('5') })

    const priceGate = hasPriceGate ? await deployPriceGate(chain, keys.OPERATOR_ADDRESS as Address) : undefined
    const environment: Record<string, string> = {
      ...keys,
      RPC_URL: chain.url,
      DATABASE_FILE: join(directory, 'stack.db'),
      API_SECRETS_FILE: join(directory, 'secrets', 'api.json'),
      ENGINE_SECRETS_FILE: join(directory, 'secrets', 'engine.json'),
      PORT: String(port),
      PRICE_WARM_UP_SECONDS: '0',
      ALLOWED_ORIGIN: origin,
      // A new one, because the usual test accounts carry strangers' code on Ink.
      TREASURY_ADDRESS: privateKeyToAddress(generatePrivateKey()),
      PROJECT_POOL_KEY: JSON.stringify(HKT_POOL),
      ...(priceGate && { PRICE_GATE_ADDRESS: priceGate }),
    }
    const [apiPort] = await Promise.all([
      startServer(processes, 'api-main', environment, /port (\d+)/),
      startServer(processes, 'engine-main', environment, /(running)/),
    ])
    return { chain, priceGate, api: `http://127.0.0.1:${apiPort}`, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

export type Stack = Awaited<ReturnType<typeof startStack>>

function generateKeys(target: string): Record<string, string> {
  const output = execFileSync('node', ['scripts/generate-keys.ts', target], { cwd: BACKEND, encoding: 'utf8' })
  return Object.fromEntries(output.trim().split(/\r?\n/).map((line) => line.split('=') as [string, string]))
}

async function startServer(processes: ChildProcess[], name: string, environment: Record<string, string>, ready: RegExp): Promise<string> {
  const child = spawn('node', [`src/${name}.ts`], { cwd: BACKEND, env: { ...process.env, ...environment }, stdio: ['ignore', 'pipe', 'inherit'] })
  processes.push(child)
  let output = ''
  for await (const chunk of child.stdout!.iterator({ destroyOnReturn: false })) {
    output += chunk
    const match = output.match(ready)
    if (match) return match[1]!
  }
  throw new Error(`${name} stopped before it was ready`)
}
