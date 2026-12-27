import { isAddressEqual, parseEventLogs, type Hex } from 'viem'
import { SEAPORT } from '../../../backend/src/chain/addresses.ts'
import { tokensOf, toSwap, type AgentOrder } from '../../../backend/src/chain/agent-order.ts'
import { hashSwap, seaportAbi } from '../../../backend/src/chain/seaport.ts'
import { receivedBy } from '../../../backend/src/chain/token-receipts.ts'
import { chain, readPricesBefore, readToken } from './chain.ts'
import { prove, type Proof, type TradeFacts } from './trade-proof.ts'
import { isPledged, type TradeReceipt } from './trade-receipt.ts'

const known = new Map<string, TradeFacts>()

/** Holds trades against the condition that was signed. Everything but the condition is read from the chain, and our server is not asked. */
export async function checkTrades({ operator, orders }: TradeReceipt): Promise<Proof> {
  if (orders.some((order) => order.trigger && !isPledged(order))) throw new Error('The condition in this receipt is not the one that was signed')
  if (orders.every(({ trades }) => trades.length === 0)) throw new Error('This receipt holds no trades')
  const { decimals } = await readToken(orders[0]!.order.poolKey.currency1)
  const legs = await Promise.all(
    orders.map(async ({ order, trigger, trades }) => {
      const orderHash = hashSwap(toSwap(order, operator))
      return { trigger, trades: await Promise.all(trades.map((trade) => readFacts(order, orderHash, trade, decimals))) }
    }),
  )
  return prove(legs, decimals)
}

async function readFacts(order: AgentOrder, orderHash: Hex, hash: Hex, decimals: number): Promise<TradeFacts> {
  const key = `${orderHash}${hash}`
  const facts = known.get(key)
  if (facts) return facts
  const receipt = await chain.getTransactionReceipt({ hash })
  const fills = parseEventLogs({ abi: seaportAbi, eventName: 'OrderFulfilled', logs: receipt.logs }).filter(
    ({ address, args }) => isAddressEqual(address, SEAPORT) && args.orderHash === orderHash,
  )
  if (fills.length === 0) throw new Error('A trade in this receipt does not belong to its order')
  const [, receives] = tokensOf(order)
  const found = {
    hash,
    prices: await readPricesBefore(order.poolKey, decimals, receipt),
    isBuy: order.zeroForOne,
    spent: fills.reduce((sum, { args }) => sum + args.offer[0]!.amount, 0n),
    // The agent passes on more than the signed minimum when the market gives more, so only the transfers tell.
    received: receivedBy(receipt.logs, receives, order.account),
  }
  known.set(key, found)
  return found
}
