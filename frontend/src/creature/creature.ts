import type { Pose } from './renderer.ts'

export interface Point {
  x: number
  y: number
}

const BLINK_SECONDS = 0.16

/** One creature on the page. Its pose eases towards what it was last told to do. */
export class Creature {
  readonly canvas: HTMLCanvasElement
  /** Client coordinates to watch. Without them it watches the pointer. */
  watched: Point | undefined
  isMelted: boolean
  isHiding: boolean
  readonly pose: Pose
  #nextBlink = 2

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.isMelted = 'melted' in canvas.dataset
    this.isHiding = 'hiding' in canvas.dataset
    const startsMelted = this.isMelted || 'rising' in canvas.dataset
    this.pose = { time: 2, eyelids: 1, melted: Number(startsMelted), hidden: Number(this.isHiding), gaze: { x: -0.4, y: 0 } }
  }

  /** `seconds` is the time since the last call. */
  move(seconds: number, pointer: Point | undefined): void {
    const { pose } = this
    pose.time += seconds
    pose.melted = ease(pose.melted, Number(this.isMelted), seconds * 2.6)
    pose.hidden = ease(pose.hidden, Number(this.isHiding), seconds * 7)

    const target = this.#gazeAt(this.watched ?? pointer)
    pose.gaze.x = ease(pose.gaze.x, target.x, seconds * 6)
    pose.gaze.y = ease(pose.gaze.y, target.y, seconds * 6)

    if (pose.time > this.#nextBlink + BLINK_SECONDS) this.#nextBlink = pose.time + 1.5 + Math.random() * 4
    const blink = (pose.time - this.#nextBlink) / BLINK_SECONDS
    pose.eyelids = blink > 0 && blink < 1 ? Math.abs(blink * 2 - 1) : 1
  }

  /** Jumps to the final pose, for visitors who prefer no motion. */
  settle(): void {
    this.pose.melted = Number(this.isMelted)
    this.pose.hidden = Number(this.isHiding)
  }

  #gazeAt(point: Point | undefined): Point {
    if (!point) return { x: -0.4, y: 0.05 }
    const { left, top, width, height } = this.canvas.getBoundingClientRect()
    return {
      x: Math.tanh((point.x - left - width / 2) / width),
      y: Math.tanh((top + height * 0.42 - point.y) / height),
    }
  }
}

function ease(from: number, to: number, amount: number): number {
  return from + (to - from) * (1 - Math.exp(-amount))
}
