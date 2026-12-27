import { createPublicClient, erc20Abi, isAddressEqual, parseAbiItem, type Address } from 'viem'
import type { Ledger } from './money-trail.ts'
import { throughNodes } from './nodes.ts'

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
/** Accounts that delegate to code with EIP-7702 still belong to a person. */
const DELEGATION_PREFIX = '0xef0100'

/** The past of a chain, read by this browser from public nodes. */
export function ledgerOf(nodes: readonly string[], weth: Address): Ledger {
  const client = createPublicClient({ transport: throughNodes(nodes) })
  const isContract = async (address: Address) => {
    const code = await client.getCode({ address })
    return !!code && !code.startsWith(DELEGATION_PREFIX)
  }
  return {
    head: () => client.getBlockNumber({ cacheTime: 0 }),
    async balanceAt(address, blockNumber) {
      const [ether, wrapped] = await Promise.all([
        client.getBalance({ address, blockNumber }),
        client.readContract({ address: weth, abi: erc20Abi, functionName: 'balanceOf', args: [address], blockNumber }),
      ])
      return ether + wrapped
    },
    etherAt: (address, blockNumber) => client.getBalance({ address, blockNumber }),
    sentBy: (address, blockNumber) => client.getTransactionCount({ address, blockNumber }),
    async payersIn(blockNumber, to) {
      const [{ transactions }, transfers] = await Promise.all([
        client.getBlock({ blockNumber, includeTransactions: true }),
        client.getLogs({ address: weth, event: TRANSFER, args: { to }, fromBlock: blockNumber, toBlock: blockNumber }),
      ])
      const senders = [
        ...transactions.filter((transaction) => transaction.value > 0n && transaction.to && isAddressEqual(transaction.to, to)).map(({ from }) => from),
        ...transfers.flatMap(({ args }) => args.from ?? []),
      ]
      const areContracts = await Promise.all(senders.map(isContract))
      return senders.filter((_, index) => !areContracts[index])
    },
  }
}
