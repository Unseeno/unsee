import { formatUnits } from 'viem'
import type { Activity, SettledTrade } from '../../backend/src/market/activity.ts'

const REFRESH_MS = 10_000
const INK_EXPLORER = 'https://explorer.inkonchain.com'
const WHOLE = new Intl.NumberFormat('en')
const THREE_DIGITS = new Intl.NumberFormat('en', { maximumSignificantDigits: 3 })
const AMOUNT = new Intl.NumberFormat('en', { maximumSignificantDigits: 6 })
const AGO = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const MOMENT = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'medium' })

interface Coin {
  address: string
  symbol: string
  decimals: number
}

interface Entry {
  row: HTMLTableRowElement
  details: HTMLTableRowElement
}

/** Shows the trades that the engine settled, as our market server reads them from the chain. */
export function startExplorer(): void {
  const section = document.querySelector<HTMLElement>('.proof')!
  const status = section.querySelector('.status')!
  const table = section.querySelector('table')!
  let entries = new Map<string, Entry>()

  const refresh = async () => {
    if (document.hidden) return
    const [activity, coins] = await Promise.all([read<Activity | null>('activity'), read<Coin[]>('coins')])
    if (!activity) return
    const { trades, wallets, eth, recent } = activity
    const figures = { trades: WHOLE.format(trades), wallets: WHOLE.format(wallets), eth: THREE_DIGITS.format(eth) }
    for (const [name, value] of Object.entries(figures)) section.querySelector(`[data-figure="${name}"]`)!.textContent = value

    // Rows stay the same elements, so open details stay open and the keyboard keeps its place.
    const known = new Map(coins.map((coin) => [coin.address.toLowerCase(), coin]))
    const shown = entries
    entries = new Map(recent.map((trade) => [keyOf(trade), shown.get(keyOf(trade)) ?? entryOf(trade, known.get(trade.token.toLowerCase()))]))
    if ([...entries.keys()].join() !== [...shown.keys()].join()) {
      table.tBodies[0]!.replaceChildren(...[...entries.values()].flatMap(({ row, details }) => [row, details]))
    }
    for (const trade of recent) entries.get(keyOf(trade))!.row.cells[0]!.textContent = ago(trade.time)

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

/** One transaction can settle several orders at the blind table. */
const keyOf = ({ hash, side, token, amount }: SettledTrade) => [hash, side, token, amount].join(' ')

function entryOf(trade: SettledTrade, coin: Coin | undefined): Entry {
  const { side, token, eth } = trade
  const symbol = coin?.symbol ?? shorten(token)
  const details = detailsOf(trade, symbol, coin?.decimals)

  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Details'
  button.ariaExpanded = 'false'
  button.addEventListener('click', () => {
    details.hidden = !details.hidden
    button.ariaExpanded = String(!details.hidden)
  })

  const row = document.createElement('tr')
  for (const content of ['', `${side === 'buy' ? 'Bought' : 'Sold'} ${symbol}`, THREE_DIGITS.format(eth), button]) row.insertCell().append(content)
  return { row, details }
}

function detailsOf({ hash, time, side, token, amount, eth }: SettledTrade, symbol: string, decimals: number | undefined): HTMLTableRowElement {
  const coins = decimals === undefined ? undefined : Number(formatUnits(BigInt(amount), decimals))
  const given = `${AMOUNT.format(eth)} ETH`
  const received = coins === undefined ? symbol : `${AMOUNT.format(coins)} ${symbol}`
  const facts: [string, string | Node][] = [
    ['Swapped', side === 'buy' ? `${given} for ${received}` : `${received} for ${given}`],
    ...(coins ? [['Price', `${AMOUNT.format(eth / coins)} ETH for one ${symbol}`] satisfies [string, string]] : []),
    ['Settled', MOMENT.format(time * 1_000)],
    ['Coin', linkTo(`token/${token}`, shorten(token))],
    ['Transaction', linkTo(`tx/${hash}`, shorten(hash))],
    ['Not on the chain', 'What the order was waiting for, and what an AI was told.'],
  ]

  const list = document.createElement('dl')
  for (const [name, value] of facts) {
    const [term, description] = [document.createElement('dt'), document.createElement('dd')]
    term.append(name)
    description.append(value)
    list.append(term, description)
  }
  const row = document.createElement('tr')
  row.className = 'details'
  row.hidden = true
  const cell = row.insertCell()
  cell.colSpan = 4
  cell.append(list)
  return row
}

function linkTo(path: string, text: string): HTMLAnchorElement {
  const link = document.createElement('a')
  link.href = `${INK_EXPLORER}/${path}`
  link.textContent = text
  return link
}

const shorten = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`

function ago(time: number): string {
  const minutes = Math.round((time - Date.now() / 1_000) / 60)
  if (minutes > -60) return AGO.format(minutes, 'minute')
  return minutes > -1_440 ? AGO.format(Math.round(minutes / 60), 'hour') : AGO.format(Math.round(minutes / 1_440), 'day')
}
