import { Creature, type Point } from './creature.ts'
import { createRenderer } from './renderer.ts'

const LONGEST_STEP_SECONDS = 0.05
const SLOW_FRAME_SECONDS = 1 / 40
const LOWEST_SHARPNESS = 0.45

/** Brings every `canvas.creature` to life and returns them by id. */
export function startCreatures(isStill: boolean): Map<string, Creature> {
  const creatures = [...document.querySelectorAll<HTMLCanvasElement>('canvas.creature')].map((canvas) => new Creature(canvas))
  void animate(creatures, isStill)
  return new Map(creatures.map((creature) => [creature.canvas.id, creature]))
}

async function animate(creatures: Creature[], isStill: boolean): Promise<void> {
  const draw = await createRenderer()
  if (!draw) {
    for (const { canvas } of creatures) delete canvas.dataset.rising
    return
  }

  const visible = new Set<Creature>()
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      const creature = creatures.find(({ canvas }) => canvas === target)!
      if (isIntersecting) visible.add(creature)
      else visible.delete(creature)
    }
  })
  for (const { canvas } of creatures) observer.observe(canvas)

  let pointer: Point | undefined
  addEventListener('pointermove', ({ clientX, clientY }) => (pointer = { x: clientX, y: clientY }), { passive: true })

  let sharpness = Math.min(devicePixelRatio, 1.5)
  let averageFrame = 1 / 60
  let last = performance.now()
  const frame = (now: number) => {
    const elapsed = (now - last) / 1000
    last = now
    for (const creature of visible) {
      if (isStill) creature.settle()
      else creature.move(Math.min(elapsed, LONGEST_STEP_SECONDS), pointer)
      draw(creature.canvas, creature.pose, sharpness)
      creature.canvas.classList.add('drawn')
    }
    // Weak graphics chips get a softer picture instead of a slow page. Long gaps come from hidden tabs.
    if (visible.size > 0 && elapsed < 0.25) averageFrame += (elapsed - averageFrame) * 0.05
    if (averageFrame > SLOW_FRAME_SECONDS && sharpness > LOWEST_SHARPNESS) {
      sharpness = Math.max(LOWEST_SHARPNESS, sharpness * 0.85)
      averageFrame = 1 / 60
    }
    if (isStill) setTimeout(() => requestAnimationFrame(frame), 250)
    else requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
