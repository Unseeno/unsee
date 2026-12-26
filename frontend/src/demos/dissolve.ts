const DISSOLVE_MS = 1_500
const FARTHEST = 190

/** Lets text drift apart like ink in water, with the `#dissolve` filter of the page. Calls back when nothing is left. */
export function dissolve(elements: Iterable<HTMLElement>, isStill: boolean, onGone?: () => void): void {
  const filter = document.querySelector('#dissolve feDisplacementMap')!
  const startedAt = performance.now()
  const frame = (now: number) => {
    // The first frame can carry a time from just before the start.
    const progress = isStill ? 1 : Math.min(1, Math.max(0, now - startedAt) / DISSOLVE_MS)
    filter.setAttribute('scale', String(FARTHEST * progress ** 1.5))
    for (const { style } of elements) {
      style.filter = progress < 1 ? 'url(#dissolve)' : ''
      style.opacity = String(1 - progress ** 2)
      style.visibility = progress < 1 ? '' : 'hidden'
    }
    if (progress < 1) requestAnimationFrame(frame)
    else onGone?.()
  }
  requestAnimationFrame(frame)
}
