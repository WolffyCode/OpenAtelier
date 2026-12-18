/**
 * Moving the canvas with ⇧⌘ and an arrow key (画布交互规格 6.1 移动画布): a press moves the view 120 screen pixels that
 * way, at any zoom, in 120 ms; held 0.3 s it moves on at 900 pixels a second; let go, it comes to rest within 0.12 s.
 * Two arrows held move it both ways, each at its own speed. The camera keeps it in the canvas's range, as it does a
 * ⇧⌘ drag (S14 五); where the range stops it, that edge lights, as for a card dragged to it — a ⇧⌘ drag stops there
 * unlit (画布模式规格一). A fixed canvas does not move and the camera says why. The minimap shows while it moves.
 * @module
 */
import type { CanvasExtent } from '../extent.ts'
import { cubicBezier } from '../layout/camera-flight.ts'
import type { BoundsHit } from '../layout/placement.ts'
import { pannedCamera, worldPointAt, type Camera, type Point, type WorldRect } from '../layout/world.ts'
import type { CameraMotion } from './camera-controller.ts'
import type { ScreenRect } from '../types.ts'

/** A way the view moves. */
export type PanDirection = 'left' | 'right' | 'up' | 'down'

/** The move's measures (画布交互规格 6.1). */
export const KEY_PAN = {
  /** One press moves the view this many screen pixels… */
  stepPx: 120,
  /** …in this long. */
  stepMs: 120,
  /** A key held this long moves the view on… */
  holdAfterMs: 300,
  /** …at this many screen pixels a second, each way held. */
  pxPerSecond: 900,
  /** Let go, the move comes to rest within this long. */
  restMs: 120,
  /** An edge the move was stopped at stays lit at least this long, so a single press shows it. */
  edgeLitMs: 400,
} as const

/** The step's easing: the canvas's `--ease` (令牌.css), cubic-bezier(.2, 0, 0, 1). */
const stepEase = cubicBezier([0.2, 0, 0, 1])
const MS_PER_SECOND = 1000
/** A camera coordinate the range changed by less than this was not stopped: floating-point noise. */
const STOPPED_EPSILON = 1e-6

/** Which way each direction moves the view, in screen pixels. */
const VIEW_MOVES: Readonly<Record<PanDirection, Point>> = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
}

/** The edge of the range a direction runs into. */
const SIDE_OF_DIRECTION: Readonly<Record<PanDirection, BoundsHit['side']>> = {
  left: 'left', right: 'right', up: 'top', down: 'bottom',
}

/** The arrow keys, by their physical code. */
const DIRECTION_OF_CODE: Readonly<Record<string, PanDirection>> = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
}

/**
 * Where an arrow let go sends no key-up, only the system's repeats tell it is still down: one never repeated within
 * this long was a press, not a hold (a system waits 0.2～0.5 s before it repeats at its usual settings)…
 */
const FIRST_REPEAT_WAIT_MS = 800
/** …and one repeated is let go once the repeats stop for this long, or twice the gap it repeats at, if longer. */
const REPEAT_GAP_MS = 150

/** The modifiers of ⇧⌘ (⇧Ctrl elsewhere): let one go and every arrow held is let go with it. */
const MODIFIER_CODES = new Set(['ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight', 'ControlLeft', 'ControlRight'])

/** What the key move reads and drives. */
export interface KeyPanSources {
  /** The camera's clock: its frames, the time, and whether the user asked for less motion. */
  readonly motion: CameraMotion
  /** The camera: what it shows now, to tell how far a pan moved it. */
  readonly camera: { getSnapshot(): Camera }
  /** Pans the camera as a pointer moved by these screen pixels; the camera keeps it in the canvas's range. */
  readonly panBy: (pointerMove: Point) => void
  /** The canvas's range: where a stopped move's edge lies, and whether the canvas pans at all. */
  readonly extent: () => CanvasExtent
  /** The card area the range is laid on, on the screen: how much of an edge is lit. */
  readonly cardArea: () => ScreenRect
  /** The edges of the range the move is stopped at now; none once it is not. */
  readonly showEdges: (edges: readonly BoundsHit[]) => void
  /** The minimap shows while something moves (C4). */
  readonly reportArranging: (isArranging: boolean) => void
  /** Where the keys are let go and the window loses the keyboard. */
  readonly keyboard: EventTarget
  /**
   * Whether an arrow let go under ⌘ sends a key-up. macOS sends none, so there a key counts as held only while the
   * system repeats it.
   */
  readonly isKeyUpSent: boolean
}

/** An arrow held down. */
interface Held {
  readonly pressedAt: number
  /** When the system first and last repeated it; none before its first repeat. */
  firstRepeatAt: number | undefined
  lastRepeatAt: number | undefined
  /** The gap between its last two repeats. */
  repeatGap: number
}

/** One press's 120-pixel step, under way. */
interface Step {
  readonly direction: PanDirection
  readonly startedAt: number
  /** How far it has gone, as a fraction of the step. */
  done: number
}

/** A move held past {@link KEY_PAN.holdAfterMs} and let go, coming to rest. */
interface Rest {
  readonly direction: PanDirection
  readonly startedAt: number
}

/** The view moved by the arrow keys. */
export class KeyPanModel {
  private readonly held = new Map<PanDirection, Held>()
  private steps: Step[] = []
  private rests: Rest[] = []
  /** When each edge the move was stopped at was last pushed against. */
  private readonly litEdges = new Map<PanDirection, number>()
  private lastFrameAt: number | undefined
  private cancelFrame: (() => void) | undefined
  private stopListening: (() => void) | undefined

  /** @param sources - the camera, its range and clock, the minimap and the keyboard. */
  constructor(private readonly sources: KeyPanSources) {}

  /**
   * An arrow pressed with ⇧⌘: the view steps that way, and moves on while the key stays down. A key the system repeats
   * while it is held does not come here again.
   * @param direction - the way the view moves.
   */
  press(direction: PanDirection): void {
    const { motion, extent, panBy } = this.sources
    if (extent().mode === 'fixed') {
      // A fixed canvas does not pan; the camera tells why, once a press, and no edge lights (画布交互规格 6.1).
      panBy({ x: 0, y: 0 })
      return
    }
    const now = motion.now()
    if (this.cancelFrame === undefined) this.begin(now)
    this.held.set(direction, { pressedAt: now, firstRepeatAt: undefined, lastRepeatAt: undefined, repeatGap: 0 })
    this.rests = this.rests.filter(rest => rest.direction !== direction)
    if (motion.isReduced()) {
      this.move(new Map([[direction, KEY_PAN.stepPx]]), now)
      return
    }
    this.steps.push({ direction, startedAt: now, done: 0 })
  }

  /**
   * An arrow let go: a move held long enough comes to rest; a step still under way finishes.
   * @param direction - the way that arrow moved the view.
   */
  release(direction: PanDirection): void {
    const held = this.held.get(direction)
    if (held === undefined) return
    this.held.delete(direction)
    const { motion } = this.sources
    const now = motion.now()
    const movesOnFrom = this.movesOnFrom(held)
    const wasMovingOn = movesOnFrom !== undefined && now >= movesOnFrom
    if (wasMovingOn && !motion.isReduced()) this.rests.push({ direction, startedAt: now })
  }

  /** Everything stops where it is: the window lost the keyboard. */
  stop(): void {
    this.held.clear()
    this.steps = []
    this.rests = []
    this.litEdges.clear()
    this.sources.showEdges([])
    this.end()
  }

  private begin(now: number): void {
    this.lastFrameAt = now
    this.sources.reportArranging(true)
    this.listen()
    this.cancelFrame = this.sources.motion.frame((at) => { this.frame(at) })
  }

  private end(): void {
    this.cancelFrame?.()
    this.cancelFrame = undefined
    this.stopListening?.()
    this.stopListening = undefined
    if (this.lastFrameAt === undefined) return
    this.lastFrameAt = undefined
    this.sources.reportArranging(false)
  }

  private listen(): void {
    const { keyboard, motion } = this.sources
    const onKeyUp = (event: Event): void => {
      if (!(event instanceof KeyboardEvent)) return
      if (MODIFIER_CODES.has(event.code)) {
        for (const direction of [...this.held.keys()]) this.release(direction)
        return
      }
      const direction = DIRECTION_OF_CODE[event.code]
      if (direction !== undefined) this.release(direction)
    }
    const onKeyDown = (event: Event): void => {
      if (!(event instanceof KeyboardEvent) || !event.repeat) return
      const direction = DIRECTION_OF_CODE[event.code]
      const held = direction === undefined ? undefined : this.held.get(direction)
      if (held === undefined) return
      const now = motion.now()
      if (held.lastRepeatAt !== undefined) held.repeatGap = now - held.lastRepeatAt
      held.firstRepeatAt ??= now
      held.lastRepeatAt = now
    }
    const onLeave = (): void => { this.stop() }
    keyboard.addEventListener('keyup', onKeyUp)
    keyboard.addEventListener('keydown', onKeyDown)
    keyboard.addEventListener('blur', onLeave)
    this.stopListening = () => {
      keyboard.removeEventListener('keyup', onKeyUp)
      keyboard.removeEventListener('keydown', onKeyDown)
      keyboard.removeEventListener('blur', onLeave)
    }
  }

  /**
   * When a held arrow starts moving the view on: after the hold wait, and where only repeats tell a key is down, not
   * before the system first repeats it — a press under ⌘ on macOS sends no key-up to end it sooner.
   * @param held - the arrow.
   * @returns the time, or none while it is not known to be held.
   */
  private movesOnFrom(held: Held): number | undefined {
    const afterWait = held.pressedAt + KEY_PAN.holdAfterMs
    if (this.sources.isKeyUpSent) return afterWait
    if (held.firstRepeatAt === undefined) return undefined
    return Math.max(afterWait, held.firstRepeatAt)
  }

  /**
   * Whether an arrow is still down, where only the system's repeats tell it.
   * @param held - the arrow.
   * @param now - the frame's time.
   * @returns false once its repeats stopped, or it was never repeated in time.
   */
  private isStillRepeated(held: Held, now: number): boolean {
    if (held.lastRepeatAt === undefined) return now - held.pressedAt <= FIRST_REPEAT_WAIT_MS
    return now - held.lastRepeatAt <= Math.max(REPEAT_GAP_MS, 2 * held.repeatGap)
  }

  private frame(now: number): void {
    const since = now - (this.lastFrameAt ?? now)
    this.lastFrameAt = now
    if (!this.sources.isKeyUpSent) {
      for (const [direction, held] of [...this.held]) {
        if (!this.isStillRepeated(held, now)) this.release(direction)
      }
    }
    const pixels = new Map<PanDirection, number>()
    const add = (direction: PanDirection, moved: number): void => {
      pixels.set(direction, (pixels.get(direction) ?? 0) + moved)
    }
    for (const step of this.steps) {
      const done = stepEase(Math.min(1, (now - step.startedAt) / KEY_PAN.stepMs))
      add(step.direction, (done - step.done) * KEY_PAN.stepPx)
      step.done = done
    }
    this.steps = this.steps.filter(step => step.done < 1)
    const perMs = KEY_PAN.pxPerSecond / MS_PER_SECOND
    for (const [direction, held] of this.held) {
      const movesOnFrom = this.movesOnFrom(held)
      if (movesOnFrom === undefined) continue
      // Held past the wait, the view moves on from where the wait ended.
      const movingFor = Math.min(since, now - movesOnFrom)
      if (movingFor > 0) add(direction, movingFor * perMs)
    }
    for (const rest of this.rests) {
      // The speed falls off as (1 − t)² over the rest: quick to slow, soft to stop.
      const left = (fraction: number): number => (1 - fraction) ** 3 / 3
      const from = Math.min(1, (now - since - rest.startedAt) / KEY_PAN.restMs)
      const to = Math.min(1, (now - rest.startedAt) / KEY_PAN.restMs)
      add(rest.direction, (left(Math.max(0, from)) - left(to)) * KEY_PAN.restMs * perMs)
    }
    this.rests = this.rests.filter(rest => now - rest.startedAt < KEY_PAN.restMs)
    this.move(pixels, now)
    if (this.cancelFrame === undefined) return
    const isGoingOn = this.held.size > 0 || this.steps.length > 0 || this.rests.length > 0 || this.litEdges.size > 0
    if (!isGoingOn) {
      this.end()
      return
    }
    this.cancelFrame = this.sources.motion.frame((at) => { this.frame(at) })
  }

  /**
   * Move the view by each direction's pixels; a direction the range cut short ends its step or rest and lights its
   * edge, which stays lit while it is pushed against and {@link KEY_PAN.edgeLitMs} after.
   * @param pixels - how many screen pixels each direction moves the view now.
   * @param now - the time.
   */
  private move(pixels: ReadonlyMap<PanDirection, number>, now: number): void {
    const viewMove = { x: 0, y: 0 }
    for (const [direction, moved] of pixels) {
      viewMove.x += VIEW_MOVES[direction].x * moved
      viewMove.y += VIEW_MOVES[direction].y * moved
    }
    const isMoving = viewMove.x !== 0 || viewMove.y !== 0
    const stopped = isMoving ? this.panStoppedAt(viewMove) : []
    for (const direction of stopped) {
      this.litEdges.set(direction, now)
      this.steps = this.steps.filter(step => step.direction !== direction)
      this.rests = this.rests.filter(rest => rest.direction !== direction)
    }
    const litBefore = this.litEdges.size
    for (const [direction, litAt] of [...this.litEdges]) {
      if (now - litAt >= KEY_PAN.edgeLitMs) this.litEdges.delete(direction)
    }
    const isLitChanged = stopped.length > 0 || this.litEdges.size !== litBefore
    if (isLitChanged) this.sources.showEdges(this.edgeHits())
  }

  /**
   * Pan the camera and tell which ways the range cut the pan short.
   * @param viewMove - how far the view moves, in screen pixels.
   * @returns the directions stopped.
   */
  private panStoppedAt(viewMove: Point): PanDirection[] {
    const { camera, panBy } = this.sources
    const before = camera.getSnapshot()
    // The view goes the way of the arrow, so the canvas under it goes the other way, as a pointer drags it.
    const pointerMove = { x: -viewMove.x, y: -viewMove.y }
    const wanted = pannedCamera(before, pointerMove)
    panBy(pointerMove)
    const after = camera.getSnapshot()
    const stopped: PanDirection[] = []
    if (Math.abs(after.x - wanted.x) > STOPPED_EPSILON) stopped.push(viewMove.x < 0 ? 'left' : 'right')
    if (Math.abs(after.y - wanted.y) > STOPPED_EPSILON) stopped.push(viewMove.y < 0 ? 'up' : 'down')
    return stopped
  }

  /** @returns the lit edges, each as long as the card area shows of it. */
  private edgeHits(): BoundsHit[] {
    const { bounds } = this.sources.extent()
    const area = this.sources.cardArea()
    const camera = this.sources.camera.getSnapshot()
    const topLeft = worldPointAt(camera, { x: area.x, y: area.y })
    const bottomRight = worldPointAt(camera, { x: area.x + area.w, y: area.y + area.h })
    const shown: WorldRect = { x: topLeft.x, y: topLeft.y, w: bottomRight.x - topLeft.x, h: bottomRight.y - topLeft.y }
    const hits: BoundsHit[] = []
    for (const direction of this.litEdges.keys()) {
      const side = SIDE_OF_DIRECTION[direction]
      const at = bounds[side]
      if (at === undefined) continue
      const isUpright = side === 'left' || side === 'right'
      const from = isUpright ? Math.max(shown.y, bounds.top ?? shown.y) : Math.max(shown.x, bounds.left ?? shown.x)
      const shownEnd = isUpright ? shown.y + shown.h : shown.x + shown.w
      const boundEnd = isUpright ? bounds.bottom : bounds.right
      hits.push({ side, at, from, to: Math.min(shownEnd, boundEnd ?? shownEnd) })
    }
    return hits
  }
}
