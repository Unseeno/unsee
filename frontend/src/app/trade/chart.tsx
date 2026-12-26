import { signal, useSignalEffect } from '@preact/signals'
import {
  CandlestickSeries,
  createChart,
  HistogramSeries,
  LineStyle,
  type AutoscaleInfo,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { useEffect, useRef } from 'preact/hooks'
import { isAddressEqual } from 'viem'
import { missions } from '../belongings.ts'
import { ETH } from '../tokens.ts'
import { formatCap, formatChange, toEth } from '../units.ts'
import { currentPrice, distanceOf, draft, pickPrice, waitsAt } from './draft.ts'
import { capAt, openAddress, openCoin, poolView, type PoolView } from './market.ts'

const COLORS = { up: '#ffffff', down: '#ff6b7d', yours: '#6675ff', grid: '#1d1d1d', text: '#b4b4b4' }
/** A price far away would squeeze the candles into a line, so the chart only makes room up to this distance. */
const FARTHEST_SHOWN = 3
const STEP = 0.01
const LEAP = 0.1

/** Shows the chart the way everybody else has it: without the visitor's plans. */
export const isPublicView = signal(false)

interface Parts {
  chart: IChartApi
  candles: ISeriesApi<'Candlestick'>
  volume: ISeriesApi<'Histogram'>
}

export function PriceChart() {
  const canvas = useRef<HTMLDivElement>(null)
  const line = useRef<HTMLDivElement>(null)
  const parts = useRef<Parts | undefined>(undefined)
  const shownPool = useRef('')
  const lines = useRef<IPriceLine[]>([])

  /** Puts the visitor's line where its price is right now. */
  const placeLine = () => {
    // The chart redraws once more while the room closes.
    if (!line.current) return
    const price = waitsAt.peek()
    const y = price && !isPublicView.peek() ? parts.current?.candles.priceToCoordinate(toEth(price)) : undefined
    const isVisible = y != null && y >= 0 && y <= (canvas.current?.clientHeight ?? 0)
    line.current.hidden = !isVisible
    if (isVisible) line.current.style.translate = `0 ${y}px`
  }

  useEffect(() => {
    const created = drawChart(canvas.current!)
    // Runs with every redraw, so the line follows zooming and scrolling.
    created.candles.attachPrimitive({ updateAllViews: placeLine })
    parts.current = created
    return () => created.chart.remove()
  }, [])

  useSignalEffect(() => {
    const view = poolView.value
    const key = view ? `${view.poolId} ${view.frame}` : ''
    if (!parts.current) return
    showBars(parts.current, view, key !== shownPool.current)
    shownPool.current = key
  })

  useSignalEffect(() => {
    waitsAt.value
    isPublicView.value
    placeLine()
    // Makes the scale consider the new price.
    parts.current?.candles.applyOptions({})
  })

  useSignalEffect(() => {
    const candles = parts.current?.candles
    const isHidden = isPublicView.value
    const address = openAddress.value
    const waiting = missions.value.filter(
      ({ waitsAt, spends, receives }) =>
        waitsAt && address && [spends, receives].some((token) => isAddressEqual(token.address, address)),
    )
    for (const old of lines.current) candles?.removePriceLine(old)
    lines.current =
      !candles || isHidden
        ? []
        : waiting.map(({ waitsAt, spends }) =>
            candles.createPriceLine({
              price: toEth(waitsAt!),
              color: COLORS.yours,
              lineWidth: 2,
              lineStyle: LineStyle.Dashed,
              title: spends.address === ETH.address ? 'Your buy' : 'Your sell',
            }),
          )
  })

  const drag = (event: PointerEvent) => {
    const { chart, candles } = parts.current!
    const handle = event.currentTarget as HTMLElement
    const top = canvas.current!.getBoundingClientRect().top
    event.preventDefault()
    handle.focus()
    handle.setPointerCapture(event.pointerId)
    // The scale stays put while the line moves, or both would chase each other.
    chart.priceScale('right').applyOptions({ autoScale: false })
    const move = ({ clientY }: PointerEvent) => {
      const height = canvas.current!.clientHeight
      const price = candles.coordinateToPrice(Math.min(Math.max(clientY - top, 0), height))
      if (price !== null) pickPrice(price)
    }
    const stop = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
      chart.priceScale('right').applyOptions({ autoScale: true })
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  const nudge = (event: KeyboardEvent) => {
    const moves: Record<string, number> = { ArrowUp: STEP, ArrowRight: STEP, ArrowDown: -STEP, ArrowLeft: -STEP, PageUp: LEAP, PageDown: -LEAP }
    const change = moves[event.key]
    if (!change || !waitsAt.value) return
    event.preventDefault()
    pickPrice(toEth(waitsAt.value) * (1 + change))
  }

  const price = waitsAt.value
  const current = currentPrice.value
  const distance = price && current ? distanceOf(price, current) : 0
  const plan = price ? `${draft.value.side === 'buy' ? 'Buy' : 'Sell'} at ${formatCap(capAt(toEth(price)))}` : ''

  return (
    <div class="chart">
      <div class="canvas" ref={canvas} role="img" aria-label={`Market cap of ${openCoin.value?.symbol ?? 'the coin'}`} />
      <div class="plan-line" ref={line} hidden>
        <div
          class="handle"
          role="slider"
          tabIndex={0}
          aria-label="The price your agent waits for"
          aria-orientation="vertical"
          aria-valuemin={-100}
          aria-valuemax={1_000}
          aria-valuenow={Math.round(distance)}
          aria-valuetext={`${plan} market cap, ${formatChange(distance)} from now`}
          onPointerDown={drag}
          onKeyDown={nudge}
        >
          {plan} <span>{formatChange(distance)}</span>
        </div>
      </div>
    </div>
  )
}

function drawChart(container: HTMLElement): Parts {
  const chart = createChart(container, {
    autoSize: true,
    layout: {
      background: { color: 'transparent' },
      textColor: COLORS.text,
      fontFamily: getComputedStyle(container).fontFamily,
      fontSize: 13,
    },
    grid: { vertLines: { color: COLORS.grid }, horzLines: { color: COLORS.grid } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.2 } },
    timeScale: { borderVisible: false, timeVisible: true, rightOffset: 6 },
    crosshair: { mode: 0 },
    localization: { priceFormatter: describeLevel },
  })
  const candles = chart.addSeries(CandlestickSeries, {
    upColor: COLORS.up,
    wickUpColor: COLORS.up,
    downColor: COLORS.down,
    wickDownColor: COLORS.down,
    borderVisible: false,
    priceLineColor: COLORS.text,
    autoscaleInfoProvider: (original: () => AutoscaleInfo | null) => {
      const info = original()
      const price = waitsAt.peek()
      if (!info?.priceRange || !price || isPublicView.peek()) return info
      const { minValue, maxValue } = info.priceRange
      const wanted = toEth(price)
      if (wanted > maxValue * FARTHEST_SHOWN || wanted < minValue / FARTHEST_SHOWN) return info
      return { ...info, priceRange: { minValue: Math.min(minValue, wanted), maxValue: Math.max(maxValue, wanted) } }
    },
  })
  const volume = chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceLineVisible: false, lastValueVisible: false })
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.86, bottom: 0 } })
  return { chart, candles, volume }
}

/** The chart counts in ETH, because orders do. Its scale speaks market cap. */
function describeLevel(priceEth: number): string {
  return formatCap(capAt(priceEth))
}

function showBars({ chart, candles, volume }: Parts, view: PoolView | undefined, isNew: boolean): void {
  const bars = view?.bars ?? []
  const last = bars.at(-1)?.[4]
  if (last && isNew) {
    // Enough digits for this coin: its last price has about five significant ones.
    const minMove = 10 ** (Math.floor(Math.log10(last)) - 4)
    candles.applyOptions({ priceFormat: { type: 'custom', formatter: describeLevel, minMove } })
  }
  candles.setData(bars.map(([time, open, high, low, close]) => ({ time: local(time), open, high, low, close })))
  volume.setData(
    bars.map(([time, open, , , close, value]) => ({ time: local(time), value, color: `${close >= open ? COLORS.up : COLORS.down}55` })),
  )
  if (isNew) {
    chart.priceScale('right').applyOptions({ autoScale: true })
    chart.timeScale().resetTimeScale()
  }
}

/** The library writes times in UTC. People read charts in their own. */
function local(time: number): UTCTimestamp {
  return (time - new Date(time * 1_000).getTimezoneOffset() * 60) as UTCTimestamp
}
