import { render } from 'preact'
import './app.css'
import './trade/trade.css'
import { loadConfig } from './config.ts'
import { wakeMascot } from './mascot.ts'
import { Shell } from './shell.tsx'
import { resumeWallet } from './wallet.ts'

if (import.meta.env.DEV && import.meta.env.VITE_TEST_WALLET_KEY) {
  const { announceTestWallet } = await import('./test-wallet.ts')
  announceTestWallet(import.meta.env.VITE_TEST_WALLET_KEY, import.meta.env.VITE_RPC_URL)
}

resumeWallet()
render(<Shell />, document.querySelector('#app')!)
wakeMascot()
void loadConfig()
