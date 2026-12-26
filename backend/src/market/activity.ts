import { formatEther, getAbiItem, isAddressEqual, type Address, type Hex } from 'viem'
import { SEAPORT, WETH } from '../chain/addresses.ts'
import type { InkClient } from '../chain/client.ts'
import { mapLimited } from '../concurrency.ts'
import { seaportAbi } from '../chain/seaport.ts'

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
  /** Wallets we test with. They would make the numbers look better than they are. */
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
    return {
      since: this.#since,
      trades: this.#trades.length,
      wallets: new Set(this.#trades.map(({ wallet }) => wallet)).size,
      eth: this.#trades.reduce((sum, { eth }) => sum + eth, 0),
      recent: this.#trades.slice(-RECENT_TRADES).reverse().map(({ wallet: _, ...trade }) => trade),
    }
  }

  async #read(from: number, to: number, genesisTime: number): Promise<void> {
    const { client, operator, ownWallets } = this.#options
    const logs = await client.getLogs({
      address: SEAPORT,
      event: getAbiItem({ abi: seaportAbi, name: 'OrderFulfilled' }),
      args: { zone: operator },
      fromBlock: BigInt(from),
      toBlock: BigInt(to),
      strict: true,
    })
    const others = logs.filter(({ args }) => !ownWallets.some((own) => isAddressEqual(own, args.offerer)))
    // Anybody can name the operator in an order and settle it themselves.
    const senders = await mapLimited(others, PARALLEL_READS, async ({ transactionHash: hash }) => (await client.getTransaction({ hash })).from)
    const settled = others.filter((_, index) => isAddressEqual(senders[index]!, operator))
    for (const { args, blockNumber, transactionHash } of settled) {
      const [given] = args.offer
      const [wanted] = args.consideration
      if (!given || !wanted) continue
      const isBuy = isAddressEqual(given.token, WETH)
      const wei = isBuy ? given.amount : args.consideration.reduce((sum, { amount }) => sum + amount, 0n)
      this.#trades.push({
        hash: transactionHash,
        time: genesisTime + Number(blockNumber),
        side: isBuy ? 'buy' : 'sell',
        token: isBuy ? wanted.token : given.token,
        eth: Number(formatEther(wei)),
        wallet: args.offerer,
      })
    }
  }
}
