import type { Creature } from '../creature/creature.ts'
import { negotiate } from './negotiation.ts'

const MARKET_PRICE = 420

/** Prices are in hundredths of a cent, so that the slider moves in whole steps. */
export function startBlindTable(dealer: Creature): void {
  const form = document.querySelector<HTMLFormElement>('.demo')!
  const limit = form.querySelector<HTMLInputElement>('input')!
  const shownLimit = form.querySelector('.yours output')!
  const theirs = form.querySelector('.theirs span')!
  const outcome = form.querySelector('.outcome')!
  const idleText = outcome.textContent

  limit.addEventListener('input', () => {
    shownLimit.textContent = inDollars(limit.valueAsNumber)
    limit.setAttribute('aria-valuetext', shownLimit.textContent)
    theirs.textContent = ''
    outcome.textContent = idleText
    delete form.dataset.outcome
    dealer.isHiding = true
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const lowestSell = 385 + Math.floor(Math.random() * 45)
    const hasSwapped = negotiate({ marketPrice: MARKET_PRICE, highestBuy: limit.valueAsNumber, lowestSell })
    form.dataset.outcome = hasSwapped ? 'swapped' : 'nothing'
    dealer.isHiding = !hasSwapped
    theirs.textContent = hasSwapped ? inDollars(lowestSell) : ''
    outcome.textContent = hasSwapped
      ? 'Swapped at $0.0420 and the pool never moved. Both signed limits are on the chain now, so both turned white.'
      : 'Nothing happened, and nobody learns why. Your agent waits as long as you allow, then tries the pool at the same limit.'
  })
}

function inDollars(price: number): string {
  return `$${(price / 10_000).toFixed(4)}`
}
