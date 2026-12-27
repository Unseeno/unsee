import { isAddressEqual } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { AgentEngine } from './agent/engine.ts'
import { JobStore } from './agent/jobs.ts'
import { readMarket } from './agent/market-source.ts'
import { MindStore } from './agent/mind-store.ts'
import { askEnclave } from './agent/model.ts'
import { Operator } from './agent/operator.ts'
import { Thinker } from './agent/thinker.ts'
import { createInkClient, createInkWallet } from './chain/client.ts'
import { networkFeeOn } from './chain/network-fee.ts'
import { priceGateAbi } from './chain/price-gate.ts'
import { loadEngineConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { repeat } from './repeat.ts'

const config = loadEngineConfig(process.env)
const { sealKeys: keys, operatorKey } = config.secrets
const client = createInkClient(config.RPC_URL)
const db = openDatabase(config.DATABASE_FILE)

const thinker =
  config.AI_API_KEY === undefined
    ? undefined
    : new Thinker({
        minds: new MindStore(db),
        keys,
        news: readMarket(config.MARKET_URL),
        ask: askEnclave({ baseUrl: config.AI_BASE_URL, apiKey: config.AI_API_KEY, models: config.AGENT_MODELS }),
      })
const operator = new Operator({
  client,
  wallet: createInkWallet(config.RPC_URL, privateKeyToAccount(operatorKey)),
  networkFee: networkFeeOn(client),
})
const engine = new AgentEngine({
  jobs: new JobStore(db),
  thinker,
  keys,
  poolManager: config.POOL_MANAGER_ADDRESS,
  priceGate: config.PRICE_GATE_ADDRESS,
  client,
  operator,
  treasury: config.TREASURY_ADDRESS,
  feeBps: config.PROTOCOL_FEE_BPS,
})

if (config.PRICE_GATE_ADDRESS) {
  const servedWallet = await client.readContract({ address: config.PRICE_GATE_ADDRESS, abi: priceGateAbi, functionName: 'OPERATOR' })
  if (!isAddressEqual(servedWallet, operator.address)) throw new Error('PRICE_GATE_ADDRESS serves another wallet than this engine')
}
await operator.prepare()
repeat('Agent engine', config.ENGINE_INTERVAL_MS, () => engine.tick())
console.log('Engine running')
