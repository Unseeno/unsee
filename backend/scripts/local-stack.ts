/**
 * Runs Unseeno on this computer, on a copy of Ink mainnet with free money, and tells the frontend where to find it.
 * The copy keeps Ink's chain id, so a transaction signed here could be replayed on the real chain. That is why the app
 * gets a wallet with a new key, which owns nothing on Ink.
 * With --price-gate it also deploys the draft contract from contracts/ and offers it in the ticket.
 */
import { spawn } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createWalletClient, erc20Abi, http, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { ink } from 'viem/chains'
import { POOL_MANAGER } from '../src/chain/addresses.ts'
import { HKT, startStack } from '../test/support/stack.ts'

const API_PORT = 8787
const MARKET_PORT = 8788
const MARKET_PROCESS = fileURLToPath(new URL('../src/market-main.ts', import.meta.url))
const SETTINGS_FILE = new URL('../../frontend/.env.development.local', import.meta.url)
const APP_ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:5173'

const testKey = generatePrivateKey()
const tester = privateKeyToAccount(testKey).address
const stack = await startStack({ origin: APP_ORIGIN, port: API_PORT, funded: [tester], hasPriceGate: process.argv.includes('--price-gate') })

// Project tokens for paying, taken from the pool of the copy.
const { chain } = stack
await chain.testClient.setBalance({ address: POOL_MANAGER, value: parseEther('10000') })
await chain.testClient.impersonateAccount({ address: POOL_MANAGER })
const pool = createWalletClient({ chain: ink, transport: http(chain.url), account: POOL_MANAGER })
await pool.writeContract({ address: HKT, abi: erc20Abi, functionName: 'transfer', args: [tester, parseEther('50000')] })
await chain.testClient.stopImpersonatingAccount({ address: POOL_MANAGER })

// Prices and charts come from the real chain, so they run ahead of the copy.
const market = spawn(process.execPath, [MARKET_PROCESS], {
  env: { ...process.env, ALLOWED_ORIGIN: APP_ORIGIN, MARKET_PORT: String(MARKET_PORT) },
  stdio: 'inherit',
})

const settings = {
  VITE_API_URL: stack.api,
  VITE_MARKET_URL: `http://127.0.0.1:${MARKET_PORT}/market`,
  VITE_RPC_URL: chain.url,
  VITE_TEST_WALLET_KEY: testKey,
  ...(stack.priceGate && { VITE_PRICE_GATE: stack.priceGate }),
}
writeFileSync(SETTINGS_FILE, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(''))
console.log(`Ready. Start the app with "npm run dev" in frontend/ and open ${APP_ORIGIN}/app/`)

process.on('SIGINT', async () => {
  rmSync(SETTINGS_FILE, { force: true })
  market.kill()
  await stack.stop()
  process.exit()
})
