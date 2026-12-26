import type { Activity, SettledTrade } from '../../backend/src/market/activity.ts'

const REFRESH_MS = 10_000
const WHOLE = new Intl.NumberFormat('en')
const THREE_DIGITS = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 })
const AGO = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

type Coins = { address: string; symbol: string }[]

/** Shows the trades that the engine settled, as our market server reads them from the chain. */
export function startExplorer(): void {
  const section = document.querySelector<HTMLElement>('.proof')!
  const status = section.querySelector('.status')!
  const table = section.querySelector('table')!

  const refresh = async () => {
    if (document.hidden) return
    const [activity, coins] = await Promise.all([read<Activity | null>('activity'), read<Coins>('coins')])
    if (!activity) return
    const { trades, wallets, eth, recent } = activity
    const figures = { trades: WHOLE.format(trades), wallets: WHOLE.format(wallets), eth: THREE_DIGITS.format(eth) }
    for (const [name, value] of Object.entries(figures)) section.querySelector(`[data-figure="${name}"]`)!.textContent = value
    const symbols = new Map(coins.map(({ address, symbol }) => [address.toLowerCase(), symbol]))
    table.tBodies[0]!.replaceChildren(...recent.map((trade) => rowOf(trade, symbols)))
    table.hidden = recent.length === 0
    status.textContent = recent.length === 0 ? 'No trades yet. The first one shows up here within seconds.' : ''
    section.ariaBusy = 'false'
  }
  const attempt = () =>
    refresh().catch(() => {
      status.textContent = 'We can’t read the chain right now. Trying again in a few seconds.'
    })

  void attempt()
  setInterval(attempt, REFRESH_MS)
  document.addEventListener('visibilitychange', attempt)
}

async function read<Answer>(what: string): Promise<Answer> {
  const response = await fetch(`${import.meta.env.VITE_MARKET_URL || '/market'}/${what}`)
  if (!response.ok) throw new Error(`The market server answered ${response.status}`)
  return response.json()
}

function rowOf({ hash, time, side, token, eth }: SettledTrade, symbols: Map<string, string>): HTMLTableRowElement {
  const proof = document.createElement('a')
  proof.href = `https://explorer.inkonchain.com/tx/${hash}`
  proof.textContent = 'Check it'
  const symbol = symbols.get(token.toLowerCase()) ?? `${token.slice(0, 6)}…${token.slice(-4)}`

  const row = document.createElement('tr')
  const cells = { When: ago(time), Trade: `${side === 'buy' ? 'Bought' : 'Sold'} ${symbol}`, ETH: THREE_DIGITS.format(eth), Proof: proof }
  for (const content of Object.values(cells)) row.insertCell().append(content)
  return row
}

function ago(time: number): string {
  const minutes = Math.round((time - Date.now() / 1_000) / 60)
  if (minutes > -60) return AGO.format(minutes, 'minute')
  return minutes > -1_440 ? AGO.format(Math.round(minutes / 60), 'hour') : AGO.format(Math.round(minutes / 1_440), 'day')
}
