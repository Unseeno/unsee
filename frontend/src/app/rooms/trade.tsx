import { useEffect } from 'preact/hooks'
import type { Address } from 'viem'
import { server } from '../config.ts'
import { useRefresh } from '../parts.tsx'
import { isPublicView, PriceChart } from '../trade/chart.tsx'
import { firstCoin } from '../trade/coin-list.ts'
import { CoinPicker, Quote } from '../trade/coins.tsx'
import { waitsAt } from '../trade/draft.ts'
import { refreshGasPrice } from '../funds.ts'
import { coins, frame, FRAMES, isMarketDown, openAddress, openCoin, poolView, refreshCoins, refreshPool } from '../trade/market.ts'
import { Holdings } from '../trade/holdings.tsx'
import { Missions } from '../trade/missions.tsx'
import { Tape } from '../trade/tape.tsx'
import { Ticket } from '../trade/ticket.tsx'
import { WaitingList } from '../trade/waiting-list.tsx'

const SECONDS_BETWEEN_COINS = 10
const SECONDS_BETWEEN_GAS_PRICES = 10
const SECONDS_BETWEEN_TRADES = 3

export function TradeRoom({ coin }: { coin: Address | undefined }) {
  useRefresh(refreshCoins, SECONDS_BETWEEN_COINS)
  useRefresh(refreshGasPrice, SECONDS_BETWEEN_GAS_PRICES)
  const isListed = coins.value !== undefined
  useEffect(() => {
    openAddress.value = (coin?.toLowerCase() as Address | undefined) ?? openAddress.value ?? firstCoin(coins.value ?? [])?.address
  }, [coin, isListed])
  useRefresh(refreshPool, SECONDS_BETWEEN_TRADES, [openCoin.value?.poolId, frame.value])

  return (
    <>
      <CoinPicker />
      <Quote />
      <section class="market" aria-label="Chart">
        <div class="tools">
          <fieldset class="frames">
            <legend>One candle covers</legend>
            {FRAMES.map((choice) => (
              <label key={choice}>
                <input type="radio" name="frame" checked={choice === frame.value} onChange={() => (frame.value = choice)} />
                <span>{choice}</span>
              </label>
            ))}
          </fieldset>
          <button class="viewer" type="button" aria-pressed={isPublicView.value} onClick={() => (isPublicView.value = !isPublicView.value)}>
            {isPublicView.value ? 'Back to your view' : 'See it as others do'}
          </button>
        </div>
        <PriceChart />
        <p class="chart-note" role="status">
          {chartNote()}
        </p>
      </section>
      <Ticket />
      <div class="below">
        <div class="mine">
          <WaitingList />
          <Missions />
          {typeof server.value === 'object' && <Holdings />}
        </div>
        <div class="theirs">
          <Tape />
        </div>
      </div>
    </>
  )
}

function chartNote(): string {
  if (isPublicView.value) return 'This is all anyone else gets: past trades. Your price isn’t here.'
  if (isMarketDown.value) return 'Prices are stuck. We keep trying.'
  if (coins.value && openAddress.value && !openCoin.value) return 'No chart for this coin: it isn’t on our list.'
  const { bars, isComplete } = poolView.value ?? { bars: [], isComplete: false }
  if (bars.length === 0) return isComplete ? 'Nobody has traded this coin lately.' : 'Reading the chain…'
  if (!isComplete) return 'Older candles are still coming in from the chain.'
  return waitsAt.value ? 'Drag the blue line to the price you want. Only you see it.' : ''
}
