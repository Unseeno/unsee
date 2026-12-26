import { computed, signal } from '@preact/signals'
import type { Address, Hex } from 'viem'
import type { Frame, ListedCoin, PoolView } from '../../../../backend/src/market/market.ts'
import { MARKET_URL } from '../settings.ts'

export type { Frame, ListedCoin, PoolView }
export const FRAMES: readonly Frame[] = ['1m', '5m', '15m', '1h', '4h']

const TIMEOUT_MS = 10_000

/** Missing until the first answer. */
export const coins = signal<ListedCoin[] | undefined>(undefined)
export const isMarketDown = signal(false)
export const frame = signal<Frame>('15m')

interface Loaded extends PoolView {
  poolId: Hex
  frame: Frame
}
const loaded = signal<Loaded | undefined>(undefined)

/** The coin on screen. Unlisted ones have an address and nothing else. */
export const openAddress = signal<Address | undefined>(undefined)
export const openCoin = computed(() => coins.value?.find(({ address }) => address === openAddress.value))
/** What all tokens together are worth in dollars at a price in ETH. People compare coins by this number. */
export function capAt(priceEth: number): number {
  const coin = openCoin.value
  return coin ? (coin.marketCapUsd / coin.priceEth) * priceEth : 0
}

/** History of the open coin. Never that of the one before it. */
export const poolView = computed(() => {
  const view = loaded.value
  return view && view.poolId === openCoin.value?.poolId && view.frame === frame.value ? view : undefined
})

export async function refreshCoins(): Promise<void> {
  try {
    coins.value = await read<ListedCoin[]>('coins')
    isMarketDown.value = false
  } catch (error) {
    isMarketDown.value = true
    throw error
  }
}

export async function refreshPool(): Promise<void> {
  const poolId = openCoin.value?.poolId
  const wanted = frame.value
  if (!poolId) return
  const view = await read<PoolView>(`pools/${poolId}?frame=${wanted}`)
  // The visitor may have moved on while this was loading.
  if (openCoin.value?.poolId === poolId && frame.value === wanted) loaded.value = { ...view, poolId, frame: wanted }
}

export function logoUrl(address: Address): string {
  return `${MARKET_URL}/logos/${address}`
}

async function read<T>(path: string): Promise<T> {
  const response = await fetch(`${MARKET_URL}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`The market answered ${response.status}`)
  return (await response.json()) as T
}
