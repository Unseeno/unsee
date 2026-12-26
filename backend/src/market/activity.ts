import { decodeFunctionData, erc20Abi, formatEther, getAbiItem, isAddressEqual, parseEventLogs, type Address, type Hex, type Log } from 'viem'
import { batchAccountAbi } from '../chain/abis.ts'
import { SEAPORT, WETH } from '../chain/addresses.ts'
import type { InkClient } from '../chain/client.ts'
import { mapLimited } from '../concurrency.ts'
import { decodeSettlement, seaportAbi } from '../chain/seaport.ts'

const BLOCKS_PER_READ = 10_000
/** Lets a block settle on every node behind the RPC address before it is read. */
const CONFIRMATIONS = 2
const RECENT_TRADES = 50
const PARALLEL_READS = 10

export interface SettledTrade {
  hash: Hex
  time: number
  side: 'buy' | 'sell'
  token: Address
  /** In the token's smallest unit. Too big for a number. */
  amount: string
  eth: number
}

export interface Activity {
  /** Unix seconds. Earlier trades are not counted. */
  since: number
  trades: number
  /** How many wallets traded. Which ones is left out on purpose. */
  wallets: number
  eth: number
  recent: SettledTrade[]
}

interface ActivityOptions {
  client: InkClient
  /** Settles every mission. An order counts if it names this wallet and this wallet sent the transaction. */
  operator: Address
  historySeconds: number
  /** Wallets we trade with ourselves. Their trades are shown, but they are not counted as users. */
  ownWallets: Address[]
}

/** What people traded through the engine, read from the chain. Ink makes one block each second. */
export class ActivityIndex {
  readonly #options: ActivityOptions
  #trades: (SettledTrade & { wallet: Address })[] = []
  #since = 0
  #nextBlock: number | undefined
  #isComplete = false

  constructor(options: ActivityOptions) {
    this.#options = options
  }

  async sync(): Promise<void> {
    const { client, historySeconds } = this.#options
    const { number, timestamp } = await client.getBlock()
    const genesisTime = Number(timestamp - number)
    const last = Number(number) - CONFIRMATIONS
    this.#since = Number(timestamp) - historySeconds
    this.#trades = this.#trades.filter(({ time }) => time >= this.#since)

    let from = this.#nextBlock ?? Math.max(0, this.#since - genesisTime)
    while (from <= last) {
      const to = Math.min(from + BLOCKS_PER_READ - 1, last)
      await this.#read(from, to, genesisTime)
      from = this.#nextBlock = to + 1
    }
    this.#isComplete = true
  }

  /** Undefined until the whole window has been read once. */
  view(): Activity | undefined {
    if (!this.#isComplete) return undefined
    const isOurs = (wallet: Address) => this.#options.ownWallets.some((own) => isAddressEqual(own, wallet))
    return {
      since: this.#since,
      trades: this.#trades.length,
      wallets: new Set(this.#trades.map(({ wallet }) => wallet).filter((wallet) => !isOurs(wallet))).size,
      eth: this.#trades.reduce((sum, { eth }) => sum + eth, 0),
      recent: this.#trades.slice(-RECENT_TRADES).reverse().map(({ wallet: _, ...trade }) => trade),
    }
  }

  async #read(from: number, to: number, genesisTime: number): Promise<void> {
    const { client, operator } = this.#options
    const logs = await client.getLogs({
      address: SEAPORT,
      event: getAbiItem({ abi: seaportAbi, name: 'OrderFulfilled' }),
      args: { zone: operator },
      fromBlock: BigInt(from),
      toBlock: BigInt(to),
      strict: true,
    })
    const blocks = new Map(logs.map(({ transactionHash, blockNumber }) => [transactionHash, blockNumber]))
    const trades = await mapLimited([...blocks], PARALLEL_READS, async ([hash, blockNumber]) => {
      const [{ from: sender, input }, { logs: events }] = await Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })])
      // Anybody can name the operator in an order and settle it themselves.
      const settlements = isAddressEqual(sender, operator) ? settlementsIn(input) : []
      return settlements
        .filter(({ settler }) => isAddressEqual(settler, operator))
        .map((settlement) => ({ hash, time: genesisTime + Number(blockNumber), wallet: settlement.offerer, ...tradeOf(settlement, events) }))
    })
    this.#trades.push(...trades.flat())
  }
}

type Settlement = ReturnType<typeof decodeSettlement>

/** Reads the engine's own calls. Tokens run code during a trade, so Seaport's events in it need not be the engine's. */
function settlementsIn(batch: Hex): Settlement[] {
  const { functionName, args } = decodeFunctionData({ abi: batchAccountAbi, data: batch })
  if (functionName !== 'executeBatch') return []
  return args[0].filter(({ target }) => isAddressEqual(target, SEAPORT)).map(({ data }) => decodeSettlement(data))
}

function tradeOf({ offerer, gives, wants }: Settlement, events: Log[]): Pick<SettledTrade, 'side' | 'token' | 'amount' | 'eth'> {
  const { token } = wants[0]!
  // The order only names the least it accepts. The pool pays the rest straight to the wallet.
  const moved = (args: { from: Address } | { to: Address }) =>
    parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: events, args })
      .filter(({ address }) => isAddressEqual(address, token))
      .reduce((sum, { args }) => sum + args.value, 0n)
  const received = moved({ to: offerer }) - moved({ from: offerer })
  return isAddressEqual(gives.token, WETH)
    ? { side: 'buy', token, amount: String(received), eth: Number(formatEther(gives.amount)) }
    : { side: 'sell', token: gives.token, amount: String(gives.amount), eth: Number(formatEther(received)) }
}
