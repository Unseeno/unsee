import { signal } from '@preact/signals'
import { isAddressEqual, type Address, type Hex } from 'viem'
import type { IssuerPublicKeys } from '../../../backend/src/credits/types.ts'
import type { ApiClient } from './api.ts'
import type { ServerProblem } from './server-notice.ts'
import { PRICE_GATE, api } from './settings.ts'

/** Answer of `GET /config`. */
interface Config {
  issuerPublicKeys: IssuerPublicKeys
  enginePublicKey: Hex
  agentCreditsPerDay: number
  /** For agents that think. Missing while the server has no AI. */
  agentAiCreditsPerDay?: number
  otcDealCredits: number
  protocolFeeBps: number
  /** The only account that can settle what users sign for their agents. */
  operator: Address
  /** The contract that the engine can trade behind. */
  priceGate?: Address
  /** Missing until the project token has launched. */
  projectToken?: Address
}

interface Server extends Config {
  api: ApiClient
}

export const server = signal<Server | ServerProblem>('loading')

export async function loadConfig(): Promise<void> {
  if (!api) {
    server.value = 'closed'
    return
  }
  try {
    server.value = { ...(await api.get<Config>('/config')), api }
  } catch {
    server.value = 'offline'
  }
}

/** For code that only runs once the rooms are on screen. */
export function openServer(): Server {
  const current = server.value
  if (typeof current === 'string') throw new Error('The server is not available')
  return current
}

/** Undefined unless the page and the engine mean the same contract. */
export function priceGate(): Address | undefined {
  const served = typeof server.value === 'object' ? server.value.priceGate : undefined
  return served && PRICE_GATE && isAddressEqual(served, PRICE_GATE) ? PRICE_GATE : undefined
}
