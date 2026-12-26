import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Address, Hex } from 'viem'
import { BATCH_ACCOUNT, POOL_MANAGER, SEAPORT, UNIVERSAL_ROUTER, WETH } from '../../src/chain/addresses.ts'
import { createInkClient } from '../../src/chain/client.ts'
import type { TestChain } from './chain.ts'
import { CACHE } from './workspace.ts'

const CODE_FILE = join(CACHE, 'ink-contracts.json')
const CONTRACTS = [POOL_MANAGER, UNIVERSAL_ROUTER, SEAPORT, WETH, BATCH_ACCOUNT]

/** Puts the contracts we rely on into a local chain, with the code that runs on Ink and at the same addresses. */
export async function installInkContracts({ testClient }: TestChain): Promise<void> {
  for (const [address, bytecode] of await readCode()) await testClient.setCode({ address, bytecode })
}

/** Needs the network the first time only. */
async function readCode(): Promise<[Address, Hex][]> {
  if (existsSync(CODE_FILE)) return JSON.parse(readFileSync(CODE_FILE, 'utf8')) as [Address, Hex][]
  const ink = createInkClient('https://rpc-gel.inkonchain.com')
  const code = await Promise.all(CONTRACTS.map(async (address): Promise<[Address, Hex]> => [address, (await ink.getCode({ address }))!]))
  // Test files run side by side, so another one may be reading.
  mkdirSync(CACHE, { recursive: true })
  const draft = `${CODE_FILE}.${process.pid}`
  writeFileSync(draft, JSON.stringify(code))
  renameSync(draft, CODE_FILE)
  return code
}
