import type { Creature } from '../creature/creature.ts'
import { startCreatures } from '../creature/troupe.ts'

const MOURNING_MS = 4_500

export const prefersStillness = matchMedia('(prefers-reduced-motion: reduce)').matches
let mascot: Creature | undefined

/** It stands between the private and the public half, and looks away while someone types on the private one. */
export function wakeMascot(): void {
  mascot = startCreatures(prefersStillness).get('mascot')
  document.addEventListener('focusin', ({ target }) => lookAway(isPrivateField(target)))
  document.addEventListener('focusout', () => lookAway(false))
}

/** Melts for a moment, when something was erased. */
export function meltMascot(): void {
  if (!mascot) return
  mascot.isMelted = true
  setTimeout(() => (mascot!.isMelted = false), MOURNING_MS)
}

function lookAway(isHiding: boolean): void {
  if (mascot) mascot.isHiding = isHiding
}

function isPrivateField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.matches('.mine :is(input, textarea)')
}
