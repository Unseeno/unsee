import { useSignal } from '@preact/signals'
import { useRef } from 'preact/hooks'
import { isAddress } from 'viem'
import { formatChange, formatPrice, formatUsd, shortAddress, shortAge } from '../units.ts'
import { arrange, namesakeOf, type Order } from './coin-list.ts'
import { coins, isMarketDown, logoUrl, openAddress, openCoin, type ListedCoin } from './market.ts'

const ORDERS: Record<Order, string> = { traded: 'Most traded', rising: 'Rising', falling: 'Falling', new: 'New' }

/** A column on wide screens. On small ones it opens from the button with the coin's name. */
export function CoinPicker() {
  const order = useSignal<Order>('traded')
  const search = useSignal('')
  const list = arrange(coins.value ?? [], order.value, search.value)
  const typed = search.value.trim()
  const isUnlisted = list.length === 0 && isAddress(typed, { strict: false })

  return (
    <nav class="coins" id="coins" popover="auto" aria-label="Coins">
      <div class="finder">
        <input
          type="search"
          aria-label="Search a coin by name or address"
          placeholder="Search"
          autocomplete="off"
          spellcheck={false}
          value={search.value}
          onInput={({ currentTarget }) => (search.value = currentTarget.value)}
        />
        <select aria-label="Order" value={order.value} onChange={({ currentTarget }) => (order.value = currentTarget.value as Order)}>
          {Object.entries(ORDERS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <ul onClick={(event) => (event.target as Element).closest('a') && document.getElementById('coins')?.hidePopover()}>
        {list.map((coin) => (
          <CoinRow key={coin.address} coin={coin} isOpen={coin.address === openAddress.value} order={order.value} />
        ))}
        {isUnlisted && (
          <li>
            <a href={`#trade/${typed}`}>
              <span class="name">
                <strong>{shortAddress(typed)}</strong>
                <small>Not on our list. Open it anyway.</small>
              </span>
            </a>
          </li>
        )}
      </ul>
      {list.length === 0 && !isUnlisted && <p class="none">{emptyText()}</p>}
    </nav>
  )
}

function emptyText(): string {
  if (isMarketDown.value && !coins.value) return 'Prices don’t load right now. We keep trying.'
  return coins.value ? 'No coin by that name. An address always works.' : 'Reading the market…'
}

function CoinRow({ coin, isOpen, order }: { coin: ListedCoin; isOpen: boolean; order: Order }) {
  const { address, symbol, change24h, marketCapUsd, volumeUsd, createdAt, trend } = coin
  return (
    <li>
      <a href={`#trade/${address}`} aria-current={isOpen ? 'true' : undefined}>
        <CoinLogo coin={coin} />
        <span class="name">
          <strong>{symbol}</strong>
          <small>{order === 'new' && createdAt ? `${shortAge(Date.now() / 1_000 - createdAt)} old` : `${formatUsd(volumeUsd)} vol`}</small>
        </span>
        <Trend prices={trend} />
        <span class="figures">
          <span>{formatUsd(marketCapUsd)}</span>
          <Change percent={change24h} />
        </span>
      </a>
    </li>
  )
}

export function Change({ percent }: { percent: number }) {
  const text = formatChange(percent)
  return <span class={text.startsWith('−') ? 'change down' : 'change'}>{text}</span>
}

/** The first letter stands in until the picture is there, or for good if there is none. */
function CoinLogo({ coin: { address, symbol, hasLogo } }: { coin: ListedCoin }) {
  return (
    <span class="logo" aria-hidden="true">
      {[...symbol][0]}
      {hasLogo && (
        <img key={address} src={logoUrl(address)} alt="" loading="lazy" decoding="async" onError={({ currentTarget }) => (currentTarget.hidden = true)} />
      )}
    </span>
  )
}

function Trend({ prices }: { prices: number[] }) {
  const lowest = Math.min(...prices)
  const span = Math.max(...prices) - lowest || 1
  const points = prices.map((price, hour) => `${(hour / Math.max(1, prices.length - 1)) * 48},${18 - ((price - lowest) / span) * 16}`)
  return (
    <svg class="trend" viewBox="0 0 48 20" aria-hidden="true">
      {points.length > 1 && <polyline points={points.join(' ')} />}
    </svg>
  )
}

/** Name and figures of the open coin. */
export function Quote() {
  const coin = openCoin.value
  const address = openAddress.value
  const copied = useSignal(false)
  const timer = useRef(0)
  if (!address) return <header class="quote" />

  const copy = async () => {
    await navigator.clipboard.writeText(address)
    copied.value = true
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => (copied.value = false), 1_500)
  }
  const original = coin && namesakeOf(coin, coins.value ?? [])

  return (
    <header class="quote">
      <button class="open-coins" type="button" popovertarget="coins" aria-label="Choose another coin">
        {coin && <CoinLogo coin={coin} />}
        <span class="symbol">{coin?.symbol ?? shortAddress(address)}</span>
      </button>
      {coin && (
        <>
          <p class="price">
            ${formatPrice(coin.priceEth * coin.ethUsd)} <Change percent={coin.change24h} />
          </p>
          <dl>
            <Figure name="Market cap" value={formatUsd(coin.marketCapUsd)} />
            <Figure name="Liquidity" value={formatUsd(coin.liquidityUsd)} />
            <Figure name="Volume in 24 h" value={formatUsd(coin.volumeUsd)} />
            <Figure name="Age" value={coin.createdAt ? shortAge(Date.now() / 1_000 - coin.createdAt) : 'unknown'} />
          </dl>
        </>
      )}
      <button class="copy" type="button" onClick={copy}>
        {copied.value ? 'Copied' : shortAddress(address)}
      </button>
      {original && (
        <p class="namesake">
          Careful: another coin called <a href={`#trade/${original.address}`}>{original.symbol}</a> has more money behind it.
        </p>
      )}
    </header>
  )
}

function Figure({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  )
}
