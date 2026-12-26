import type { Creature } from '../creature/creature.ts'
import { dissolve } from './dissolve.ts'
import { minimumFor, runMission, samplePrices, SIGNED_AT, type Fill, type Mission } from './mission.ts'

const RUN_MS = 5_200
const ERASE_AFTER_MS = 1_600
/** The chart shows prices from `HIGHEST` down to `LOWEST`, relative to the price at signing. */
const HIGHEST = 1.07
const LOWEST = 0.68

const count = new Intl.NumberFormat('en-US')

type Stage = 'writing' | 'waiting' | 'traded' | 'erased'

const STATUS: Record<Stage, string> = {
  writing: 'Change the blue parts. They’re yours.',
  waiting: 'Your agent is watching. Nobody else’s chart has the blue line.',
  traded: 'Done. The amounts and your signed minimum just went public. Your trigger didn’t.',
  erased: 'Your rule is erased. What’s left is what everyone can see anyway.',
}

export function startMission(lookout: Creature, isStill: boolean): void {
  const form = document.querySelector<HTMLFormElement>('.mission')!
  const [drop, spend] = form.querySelectorAll('select')
  const minimum = form.querySelector('.sentence output')!
  const line = form.querySelector('polyline')!
  const trigger = form.querySelector<HTMLElement>('.trigger')!
  const chart = form.querySelector('.chart')!
  const erasable = form.querySelectorAll<HTMLElement>('.erasable')
  const trade = form.querySelector<HTMLElement>('.trade')!
  const ledger = form.querySelector('.ledger ol')!
  const status = form.querySelector('[role=status]')!
  const button = form.querySelector('button')!

  const market = samplePrices()
  const signedPrice = market[SIGNED_AT]!
  const prices = market.map((price) => price / signedPrice)

  const mission = (): Mission => ({ dropPercent: Number(drop!.value), spendEth: Number(spend!.value) })
  const drawUntil = (index: number) => {
    line.setAttribute('points', prices.slice(0, index + 1).map((price, x) => `${x},${heightOf(price)}`).join(' '))
    const { left, top, width, height } = chart.getBoundingClientRect()
    lookout.watched = { x: left + (index / (prices.length - 1)) * width, y: top + (heightOf(prices[index]!) / 100) * height }
  }

  const enter = (stage: Stage) => {
    form.dataset.stage = stage
    lookout.isMelted = stage === 'erased'
    status.textContent = STATUS[stage]
    button.disabled = stage === 'waiting' || stage === 'traded'
    button.textContent = stage === 'erased' ? 'Write another rule' : 'Send the agent'
    for (const select of [drop!, spend!]) select.disabled = stage !== 'writing'
  }

  const showRule = () => {
    minimum.textContent = `${count.format(minimumFor(mission()))} HKT`
    trigger.style.top = `${heightOf(1 - mission().dropPercent / 100)}%`
  }

  const settle = (fill: Fill) => {
    trade.style.left = `${(fill.index / (prices.length - 1)) * 100}%`
    trade.style.top = `${heightOf(prices[fill.index]!)}%`
    const entry = document.createElement('li')
    entry.textContent =
      `0x3f…a1 swapped ${spend!.value} ETH for ${count.format(fill.received)} HKT, ` +
      `minimum ${count.format(fill.minimum)} HKT`
    ledger.append(entry)
    enter('traded')
    setTimeout(() => {
      enter('erased')
      dissolve(erasable, isStill)
    }, ERASE_AFTER_MS)
  }

  const run = () => {
    const fill = runMission(mission(), prices, SIGNED_AT)!
    const last = prices.length - 1
    const startedAt = performance.now()
    let hasTraded = false
    enter('waiting')
    const frame = (now: number) => {
      const progress = isStill ? 1 : Math.min(1, (now - startedAt) / RUN_MS)
      const index = SIGNED_AT + Math.floor(progress * (last - SIGNED_AT))
      drawUntil(index)
      if (!hasTraded && index >= fill.index) {
        hasTraded = true
        settle(fill)
      }
      if (progress < 1) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }

  const reset = () => {
    drawUntil(SIGNED_AT)
    lookout.watched = undefined
    for (const element of erasable) element.style.cssText = ''
    showRule()
    enter('writing')
  }

  form.addEventListener('change', () => form.dataset.stage === 'writing' && showRule())
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (form.dataset.stage === 'erased') reset()
    else run()
  })
  reset()
}

/** Percentage from the top of the chart. */
function heightOf(price: number): number {
  return ((HIGHEST - price) / (HIGHEST - LOWEST)) * 100
}
