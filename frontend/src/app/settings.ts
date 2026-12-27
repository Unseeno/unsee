import type { Address } from 'viem'
import { browserStorage } from './browser-storage.ts'
import { createApiClient } from './api.ts'

const INK_NODES = ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com']
const { VITE_API_URL, VITE_MARKET_URL, VITE_PRICE_GATE, VITE_RPC_URL, VITE_WALLETCONNECT_PROJECT_ID } = import.meta.env as Record<string, string | undefined>

/** Ink's public nodes. The next one is asked when the one before doesn't answer. */
export const NODES: readonly string[] = VITE_RPC_URL ? [VITE_RPC_URL] : INK_NODES
/** Only this wallet settles for us. A receipt that names another one says nothing about our engine. */
export const ENGINE_WALLET = '0x0557933bbc8B320d4e1adc5bC24CAF6B18F9aed4'
/** The contract that enforces price conditions. Written into the page, so that our server can't swap it for another. */
export const PRICE_GATE = VITE_PRICE_GATE as Address | undefined
export const EXPLORER_URL = 'https://explorer.inkonchain.com'
/** Public prices come from a server of their own, which works before launch as well. */
export const MARKET_URL = VITE_MARKET_URL || '/market'
/** From dashboard.reown.com. Public, and tied to our domain. Without it, only wallets in this browser are offered. */
export const WALLETCONNECT_PROJECT_ID = VITE_WALLETCONNECT_PROJECT_ID || ''
/** Missing until launch. The app then says that it isn't open yet. */
export const api = VITE_API_URL ? createApiClient(VITE_API_URL, () => browserStorage.saved()) : undefined
