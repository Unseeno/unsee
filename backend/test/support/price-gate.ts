import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import type { Abi, Address, Hex } from 'viem'
import { POOL_MANAGER, SEAPORT } from '../../src/chain/addresses.ts'
import type { TestChain } from './chain.ts'

const CONTRACTS = new URL('../../../contracts/', import.meta.url)

/** Builds the draft contract. Needs Foundry, and `npm install` in contracts/. */
export function buildPriceGate(operator: Address): { abi: Abi; bytecode: Hex; args: Address[] } {
  execFileSync('forge', ['build'], { cwd: CONTRACTS, stdio: 'ignore' })
  const { abi, bytecode } = JSON.parse(readFileSync(new URL('out/PriceGate.sol/PriceGate.json', CONTRACTS), 'utf8'))
  return { abi, bytecode: bytecode.object, args: [SEAPORT, POOL_MANAGER, operator] }
}

export function deployPriceGate(chain: TestChain, operator: Address): Promise<Address> {
  const { args, ...contract } = buildPriceGate(operator)
  return chain.deploy(contract, args)
}
