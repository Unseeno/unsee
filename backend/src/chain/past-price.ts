import { keccak256, toHex, toRlp, type Address, type Hex } from 'viem'
import type { InkClient } from './client.ts'
import { priceSlotOf } from './pools.ts'

/** Shows a contract what a pool's price was when a block ended. */
export interface PastPrice {
  blockNumber: bigint
  header: Hex
  accountProof: Hex[]
  storageProof: Hex[]
}

/** A block's header in the order that its hash covers. Later fields are missing on chains without the matching upgrade. */
const HEADER_FIELDS = [
  'parentHash', 'sha3Uncles', 'miner', 'stateRoot', 'transactionsRoot', 'receiptsRoot', 'logsBloom', 'difficulty', 'number', 'gasLimit', 'gasUsed',
  'timestamp', 'extraData', 'mixHash', 'nonce', 'baseFeePerGas', 'withdrawalsRoot', 'blobGasUsed', 'excessBlobGas', 'parentBeaconBlockRoot', 'requestsHash',
] as const
const NUMBERS: ReadonlySet<string> = new Set(['difficulty', 'number', 'gasLimit', 'gasUsed', 'timestamp', 'baseFeePerGas', 'blobGasUsed', 'excessBlobGas'])

export async function provePrice(client: InkClient, poolManager: Address, poolId: Hex, blockNumber: bigint): Promise<PastPrice> {
  const [block, proof] = await Promise.all([
    client.request({ method: 'eth_getBlockByNumber', params: [toHex(blockNumber), false] }),
    client.getProof({ address: poolManager, storageKeys: [priceSlotOf(poolId)], blockNumber }),
  ])
  if (!block) throw new Error('The block is not there yet')
  const header = encodeHeader(block as unknown as Record<string, Hex | undefined>)
  if (keccak256(header) !== block.hash) throw new Error('Block headers have a field that we do not know')
  return { blockNumber, header, accountProof: proof.accountProof, storageProof: proof.storageProof[0]!.proof }
}

function encodeHeader(block: Record<string, Hex | undefined>): Hex {
  const fields = HEADER_FIELDS.flatMap((name) => {
    const value = block[name]
    if (!value) return []
    return [NUMBERS.has(name) ? withoutZeros(value) : value]
  })
  return toRlp(fields)
}

/** RLP writes numbers without leading zeros, and zero as nothing. */
const withoutZeros = (value: Hex): Hex => (BigInt(value) === 0n ? '0x' : toHex(BigInt(value)))
