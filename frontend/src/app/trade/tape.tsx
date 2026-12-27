import { useSignal } from '@preact/signals'
import { useEffect } from 'preact/hooks'
import { isAddressEqual } from 'viem'
import { EXPLORER_URL } from '../settings.ts'
import { formatCap, formatUsd, plural, shortAddress, shortAge } from '../units.ts'
import { account } from '../wallet.ts'
import { capAt, openCoin, poolView } from './market.ts'

/** The latest trades with the wallets behind them, the way the chain shows them to anyone. */
export function Tape() {
  const now = useSignal(Date.now() / 1_000)
  useEffect(() => {
    const timer = setInterval(() => (now.value = Date.now() / 1_000), 1_000)
    return () => clearInterval(timer)
  }, [])
  const trades = poolView.value?.trades ?? []
  const wallets = new Set(trades.flatMap(({ trader }) => trader ?? [])).size
  const ethUsd = openCoin.value?.ethUsd ?? 0

  return (
    <section class="tape">
      <h2>What everyone sees</h2>
      <p>
        {trades.length === 0
          ? 'No trades to show yet.'
          : `${wallets === 0 ? 'These wallets' : plural(wallets, 'wallet')} traded here last, and anyone can follow them. A waiting mission never shows up.`}
      </p>
      {trades.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Wallet</th>
              <th scope="col">Trade</th>
              <th scope="col">Market cap</th>
              <th scope="col">Age</th>
            </tr>
          </thead>
          <tbody>
            {trades.map(({ hash, trader, side, eth, price, time }) => (
              <tr key={hash}>
                <td>
                  <a href={`${EXPLORER_URL}/${trader ? `address/${trader}` : `tx/${hash}`}`} target="_blank" rel="noreferrer">
                    {trader ? (account.value && isAddressEqual(trader, account.value) ? 'You' : shortAddress(trader)) : 'Look it up'}
                  </a>
                </td>
                <td class={side}>
                  {side === 'buy' ? 'Bought' : 'Sold'} {formatUsd(eth * ethUsd)}
                </td>
                <td>{formatCap(capAt(price))}</td>
                <td>{shortAge(now.value - time)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
