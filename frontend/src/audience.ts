const ROWS = 4
const COINS_PER_ROW = 14
const SYMBOLS = ['eth', 'btc', 'usd', 'eth', 'usd', 'btc', 'eth']
/** The visitor's own coin. It never turns around. */
const YOURS = { row: 2, column: 7 }

/** How close the pointer gets, in coin widths, before a coin turns around to look. */
const NOTICES_WITHIN = 1.6
const PEEK_EVERY_MS = 600
const PEEK_FOR_MS = 1_700

/** Fills `container` with coins that turn around and watch the pointer. Now and then one peeks by itself. */
export function startAudience(container: HTMLElement, isStill: boolean): void {
  const watchers: HTMLElement[] = []
  for (let row = 0; row < ROWS; row++) {
    const line = document.createElement('div')
    for (let column = 0; column < COINS_PER_ROW; column++) {
      const isYours = row === YOURS.row && column === YOURS.column
      const coin = createCoin(isYours ? 'hat' : SYMBOLS[(row * 3 + column) % SYMBOLS.length]!)
      if (isYours) coin.classList.add('yours')
      else watchers.push(coin)
      line.append(coin)
    }
    container.append(line)
  }

  const watch = ({ clientX, clientY }: PointerEvent) => {
    const { top, bottom } = container.getBoundingClientRect()
    if (bottom < 0 || top > innerHeight) return
    const places = watchers.map((coin) => coin.getBoundingClientRect())
    watchers.forEach((coin, index) => {
      const { left, top, width, height } = places[index]!
      const x = clientX - left - width / 2
      const y = clientY - top - height / 2
      const distance = Math.hypot(x, y)
      coin.classList.toggle('watching', distance < NOTICES_WITHIN * coin.offsetWidth)
      const pull = 26 / Math.max(distance, 26)
      coin.querySelector<HTMLElement>('.pupil')!.style.translate = `${x * pull}% ${y * pull}%`
    })
  }
  addEventListener('pointermove', watch, { passive: true })
  addEventListener('pointerdown', watch, { passive: true })
  if (isStill) return

  let isVisible = false
  new IntersectionObserver(([entry]) => (isVisible = entry!.isIntersecting)).observe(container)
  setInterval(() => {
    if (!isVisible) return
    const coin = watchers[Math.floor(Math.random() * watchers.length)]!
    coin.classList.add('watching')
    setTimeout(() => coin.classList.remove('watching'), PEEK_FOR_MS)
  }, PEEK_EVERY_MS)
}

function createCoin(symbol: string): HTMLElement {
  const coin = document.createElement('span')
  coin.className = 'coin'
  coin.innerHTML = `
    <span class="symbol"><svg><use href="#${symbol}" /></svg></span>
    <span class="eye"><span class="pupil"></span></span>`
  return coin
}
