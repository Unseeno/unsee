import { browserStorage } from './browser-storage.ts'
import { createApiClient } from './api.ts'

const DEFAULT_RPC_URL = 'https://rpc-gel.inkonchain.com'
const { VITE_API_URL, VITE_MARKET_URL, VITE_RPC_URL, VITE_WALLETCONNECT_PROJECT_ID } = import.meta.env as Record<string, string | undefined>

export const RPC_URL = VITE_RPC_URL || DEFAULT_RPC_URL
export const EXPLORER_URL = 'https://explorer.inkonchain.com'
/** Public prices come from a server of their own, which works before launch as well. */
export const MARKET_URL = VITE_MARKET_URL || '/market'
/** From dashboard.reown.com. Public, and tied to our domain. Without it, only wallets in this browser are offered. */
export const WALLETCONNECT_PROJECT_ID = VITE_WALLETCONNECT_PROJECT_ID || ''
/** Missing until launch. The app then says that it isn't open yet. */
export const api = VITE_API_URL ? createApiClient(VITE_API_URL, () => browserStorage.saved()) : undefined
