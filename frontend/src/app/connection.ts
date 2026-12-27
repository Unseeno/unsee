import { signal } from '@preact/signals'
import { chain } from './chain.ts'

const SECONDS_BETWEEN_CHECKS = 12
/** One lost answer is normal. */
const FAILURES_UNTIL_SILENT = 2

export type Connection = 'fine' | 'offline' | 'silent'

/** Whether what is on screen can be up to date. */
export const connection = signal<Connection>('fine')

/** Keeps asking Ink for its newest block. Balances and missions stop changing without a word when nobody answers. */
export function watchConnection(): () => void {
  let failures = 0
  const check = async () => {
    if (!navigator.onLine) {
      connection.value = 'offline'
      return
    }
    failures = await chain.getBlockNumber({ cacheTime: 0 }).then(
      () => 0,
      () => failures + 1,
    )
    if (failures === 0) connection.value = 'fine'
    else if (failures >= FAILURES_UNTIL_SILENT) connection.value = 'silent'
  }
  const recheck = () => void check()
  recheck()
  addEventListener('online', recheck)
  addEventListener('offline', recheck)
  const timer = setInterval(() => document.hidden || recheck(), SECONDS_BETWEEN_CHECKS * 1_000)
  return () => {
    clearInterval(timer)
    removeEventListener('online', recheck)
    removeEventListener('offline', recheck)
  }
}
