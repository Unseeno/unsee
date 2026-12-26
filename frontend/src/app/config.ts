import { signal } from '@preact/signals'
import type { Address, Hex } from 'viem'
import type { IssuerPublicKeys } from '../../../backend/src/credits/types.ts'
import type { ApiClient } from './api.ts'
import { api } from './settings.ts'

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
  /** Missing until the project token has launched. */
  projectToken?: Address
}

interface Server extends Config {
  api: ApiClient
}

/** `closed` before launch, `offline` when the server doesn't answer. */
export const server = signal<Server | 'loading' | 'closed' | 'offline'>('loading')

export async function loadConfig(): Promise<void> {
  if (!api) {
    server.value = 'closed'
    return
  }
  server.value = 'loading'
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
