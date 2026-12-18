/**
 * The camera of one window (0310 §6.2, spec「交互规则 · 手势」「缩放三档」, 镜头过渡规格 S3): where it looks, the canvas
 * area, and every move of it — panning, ⇧⌘ + wheel and pinch zooming, key and menu zoom steps, 100%, framing all cards
 * and bringing a card to the user. Every move that is not the hand's own flies frame by frame along the paths of
 * `camera-flight.ts`; {@link CameraController.flight} tells the card layer what the flight shows.
 * @module
 */
import {
  cameraFitting, cameraRevealing, nextZoomStep, wheelZoomedCamera, zoomAroundCenter, zoomTier, type WheelDelta, type WheelZoom,
  type ZoomTier,
} from '../layout/camera.ts'
import { cameraCentering, isWithinSnap, planFlight, type CameraFlight } from '../layout/camera-flight.ts'
import {
  ACTUAL_SIZE, cameraInsideInsets, cameraOutsideInsets, pannedCamera, usableAreaOf, viewportOf, worldPointAt,
  type AreaInsets, type AreaSize, type Camera, type Point, type WorldRect,
} from '../layout/world.ts'
import { cameraInExtent, type CanvasExtent } from '../extent.ts'
import type { CardId, ScreenRect } from '../types.ts'
import { ValueSource } from './observable.ts'

/** The zoom chip shows whole percents. */
const SHOWN_ZOOM_PER_UNIT = 100

/** The window's clock for flights: animation frames, the time, and whether the user asked for reduced motion. */
export interface CameraMotion {
  /**
   * Run once on the next animation frame.
   * @returns cancel it.
   */
  readonly frame: (run: (now: number) => void) => () => void
  readonly now: () => number
  /** `prefers-reduced-motion: reduce`: moves jump instead of flying (S3 2.10). */
  readonly isReduced: () => boolean
}

/**
 * The clock of a browser window: its animation frames, `performance.now()` and its reduced-motion preference.
 * @param window - the window.
 * @returns the clock.
 */
export function windowCameraMotion(window: Window): CameraMotion {
  // Asked at each move, so turning the preference on takes effect at once.
  const reducedMotion = (): MediaQueryList => window.matchMedia('(prefers-reduced-motion: reduce)')
  return {
    frame: (run) => {
      const handle = window.requestAnimationFrame(run)
      return () => { window.cancelAnimationFrame(handle) }
    },
    now: () => window.performance.now(),
    isReduced: () => reducedMotion().matches,
  }
}

/** What the camera reads of the canvas besides itself. */
export interface CameraControllerOptions {
  /** This window's camera. */
  readonly camera: ValueSource<Camera>
  /** The size of the canvas area. */
  readonly area: ValueSource<AreaSize>
  /** What the shell's bars take of each edge of the area; framing and revealing keep inside the rest. */
  readonly insets: () => AreaInsets
  /** The canvas's range: a bounded canvas holds the camera at 100% and on its range (S14 四、五). */
  readonly extent: () => CanvasExtent
  /** The card area the range is laid on, on the screen. */
  readonly cardArea: () => ScreenRect
  /** A zoom, or a pan on a fixed canvas, that the canvas's mode refuses: the window says why (S14 四). */
  readonly onLocked: (refused: LockedGesture) => void
  /** A maximized card covers the canvas; the camera under it stays put (spec 4-11). */
  readonly isLocked: () => boolean
  /** The cards in the world, pinned ones left out: what framing all cards frames. */
  readonly worldCards: () => readonly WorldRect[]
  readonly motion: CameraMotion
}

/** What a bounded canvas refuses: zooming, or on a fixed canvas also panning. */
export type LockedGesture = 'zoom' | 'pan'

/** The card a reveal brings to the user. */
export interface RevealTarget {
  readonly cardId: CardId
  readonly rect: WorldRect
  /** A pinned card sits on the screen already; bringing it to the user only gives it the focus (S3 2.8). */
  readonly isPinned: boolean
}

/**
 * How a reveal moves the camera: only a move the user asked for moves it (L7, S3, owner 12-16). Aiming at a card puts
 * it in the middle (⇧⌘2, the Sessions panel, search, notifications); a card just opened is shown with the least move.
 */
export interface CameraRevealOptions {
  readonly userInitiated: boolean
  readonly center: boolean
}

/** What a flight in progress shows besides the camera (S3 2.2, 2.6, 3). */
export interface CameraFlightView {
  /** The card flown to, if any. */
  readonly targetCardId: CardId | undefined
  /** The other cards are dimmed (far flights, until the focus frame comes). */
  readonly dimsOthers: boolean
  /** The target's focus frame may show: from 60% of a near flight, 75% of a far one. */
  readonly isFocusShown: boolean
  /**
   * Where the camera passes, start and end included, sampled evenly in time: the cards seen from any of them are drawn
   * before the camera gets there (C11, S3 「路上要经过的卡提前挂好」).
   */
  readonly path: readonly Camera[]
}

/** How many even steps a flight's path is sampled in. */
const FLIGHT_PATH_STEPS = 8

/**
 * What a card shows of a flight (S3 2.2, 3): the target holds its focus frame back until its moment, then fades it in;
 * the others are dimmed on a far flight until then.
 */
export type CardFlightRole = 'arriving' | 'target' | 'dimmed' | 'flying'

/**
 * A card's part in a flight.
 * @param flight - the flight in progress, if any.
 * @param cardId - the card.
 * @returns its role; undefined while no flight is on.
 */
export function cardFlightRole(flight: CameraFlightView | undefined, cardId: CardId): CardFlightRole | undefined {
  if (flight === undefined) return undefined
  if (flight.targetCardId === cardId) return flight.isFocusShown ? 'target' : 'arriving'
  return flight.dimsOthers ? 'dimmed' : 'flying'
}

interface Playing {
  readonly flight: CameraFlight
  readonly path: readonly Camera[]
  readonly startedAt: number
  readonly targetCardId: CardId | undefined
  readonly to: Camera
  cancelFrame: () => void
  hasChangedTier: boolean
}

/** The camera of one window and its moves. */
export class CameraController {
  readonly camera: ValueSource<Camera>
  readonly area: ValueSource<AreaSize>
  /** The tier cards draw in at the camera's zoom (spec「缩放三档」); it holds still during a flight (S3 2.7). */
  readonly tier = new ValueSource<ZoomTier>('normal')
  /** The flight in progress; undefined while the camera rests or follows the hand. */
  readonly flight = new ValueSource<CameraFlightView | undefined>(undefined)
  /** Counts the moves made at once for reduced motion; the stage fades the canvas in after each (S3 2.10). */
  readonly jumps = new ValueSource(0)
  private lastWheelZoom: WheelZoom | undefined
  private playing: Playing | undefined
  /** Where a flight stopped by a key was going; the next zoom step goes on from there. */
  private landingZoom: number | undefined

  /** @param options - the camera, the area, the clock and what the camera reads of the canvas. */
  constructor(private readonly options: CameraControllerOptions) {
    this.camera = options.camera
    this.area = options.area
  }

  /** @returns the world rectangle in sight. */
  viewport(): WorldRect {
    return viewportOf(this.camera.getSnapshot(), this.area.getSnapshot())
  }

  /**
   * The world point under a screen point of the canvas area.
   * @param screen - pixels relative to the canvas area's top-left corner.
   * @returns the world point.
   */
  worldAt(screen: Point): Point {
    return worldPointAt(this.camera.getSnapshot(), screen)
  }

  /**
   * Pan by a pointer movement; a flight stops where it is first.
   * @param delta - screen pixels moved since the last call.
   */
  panBy(delta: Point): void {
    if (this.options.isLocked()) return
    const extent = this.options.extent()
    if (extent.mode === 'fixed') {
      this.options.onLocked('pan')
      return
    }
    this.cancelFlight()
    this.landingZoom = undefined
    // A growing canvas pans only the way it grows, and not back past where its range starts (S14 五).
    this.camera.set(cameraInExtent(pannedCamera(this.camera.getSnapshot(), delta), extent, this.options.cardArea()))
  }

  /**
   * Zoom by one ⇧⌘ + wheel or pinch event; a flight stops where it is first.
   * @param wheel - the event's delta.
   * @param anchor - the pointer relative to the canvas area.
   */
  wheelZoom(wheel: WheelDelta, anchor: Point): void {
    if (this.options.isLocked() || this.refusesZoom()) return
    this.cancelFlight()
    this.landingZoom = undefined
    const current = this.camera.getSnapshot()
    const last = this.lastWheelZoom
    // The pinch goes on from the hand's zoom only while nothing else moved the camera since its last event.
    const handZoom = last !== undefined && last.camera === current ? last.handZoom : current.zoom
    const zoomed = wheelZoomedCamera(current, wheel, anchor, handZoom)
    this.camera.set(zoomed.camera)
    // The camera keeps its old value when the new one is the same, as while a pinch rests at 100%.
    this.lastWheelZoom = { camera: this.camera.getSnapshot(), handZoom: zoomed.handZoom }
  }

  /**
   * Keep {@link tier} following the camera while no flight holds it.
   * @returns stop following.
   */
  followZoomTier(): () => void {
    const update = (): void => {
      if (this.playing === undefined) this.updateTier()
    }
    update()
    return this.camera.subscribe(update)
  }

  /**
   * Zoom one 10% step around the middle of the canvas area.
   * @param direction - 1 in, -1 out.
   */
  zoomStep(direction: 1 | -1): void {
    if (this.refusesZoom()) return
    // Steps add up: a key pressed while the last step flies goes on from where that one was going, so two quick ⇧⌘−
    // from 40% reach 20%. Resting, a step goes from the zoom the chip shows (100.4% steps as 100%).
    const shown = Math.round(this.camera.getSnapshot().zoom * SHOWN_ZOOM_PER_UNIT) / SHOWN_ZOOM_PER_UNIT
    const base = this.playing?.to.zoom ?? this.landingZoom ?? shown
    this.flyAroundCenter(nextZoomStep(base, direction))
  }

  /** Back to 100% around the middle of the canvas area. */
  actualSize(): void {
    if (this.refusesZoom()) return
    this.flyAroundCenter(ACTUAL_SIZE)
  }

  /** @returns the world rectangle in sight outside the bars: what a card shown to the user must be inside. */
  usableViewport(): WorldRect {
    const insets = this.options.insets()
    return viewportOf(cameraInsideInsets(this.camera.getSnapshot(), insets), usableAreaOf(this.area.getSnapshot(), insets))
  }

  /** Frame every card in the world outside the bars; with none, nothing moves. */
  fitAll(): void {
    if (this.refusesZoom()) return
    const insets = this.options.insets()
    const usable = usableAreaOf(this.area.getSnapshot(), insets)
    const fittedInside = cameraFitting(this.options.worldCards(), usable)
    if (fittedInside === undefined) return
    const middle = worldPointAt(fittedInside, { x: usable.width / 2, y: usable.height / 2 })
    this.fly(cameraOutsideInsets(fittedInside, insets), middle, undefined)
  }

  /**
   * Bring a card to the user (S3 2): aimed at, it flies to the middle; just opened, the least move shows it whole. A
   * pinned card, or one aimed at that is already within 24 screen pixels of the middle, keeps the camera where it is.
   * @param target - the card.
   * @param options - whether the user asked for it, and whether it is aimed at.
   */
  reveal(target: RevealTarget, options: CameraRevealOptions): void {
    if (!options.userInitiated || target.isPinned) return
    const from = this.camera.getSnapshot()
    // Shown outside the bars: the middle and the margins are those of the part the bars leave free.
    const insets = this.options.insets()
    const usable = usableAreaOf(this.area.getSnapshot(), insets)
    const inside = cameraInsideInsets(from, insets)
    const toInside = options.center ? cameraCentering(inside, target.rect, usable) : cameraRevealing(inside, target.rect, usable)
    // A bounded canvas moves only the way it can: a fixed one not at all, the card just takes the focus (S14 六).
    const bounded = (camera: Camera) => cameraInExtent(camera, this.options.extent(), this.options.cardArea())
    const to = toInside === inside ? from : bounded(cameraOutsideInsets(toInside, insets))
    const isNearlyThere = options.center && isWithinSnap(from, to)
    if (to === from || isNearlyThere) return
    const anchor = { x: target.rect.x + target.rect.w / 2, y: target.rect.y + target.rect.h / 2 }
    this.fly(to, anchor, options.center ? target.cardId : undefined)
  }

  /** Stop a flight where it is (S3 2.9): the next move starts from here. */
  cancelFlight(): void {
    const playing = this.playing
    if (playing === undefined) return
    playing.cancelFrame()
    this.playing = undefined
    this.landingZoom = playing.to.zoom
    this.flight.set(undefined)
    this.updateTier()
  }

  /** @returns whether the canvas's mode refuses zooming; it says so to the window then. */
  private refusesZoom(): boolean {
    if (this.options.extent().mode === 'free') return false
    this.options.onLocked('zoom')
    return true
  }

  /** Put the camera on the range again: the range, the card area or the canvas shown changed (S14 二). */
  keepInExtent(): void {
    const camera = this.camera.getSnapshot()
    const held = cameraInExtent(camera, this.options.extent(), this.options.cardArea())
    if (held === camera) return
    this.jumpTo(held)
  }

  /**
   * Put the camera somewhere at once, not by the hand or a flight (switching the canvas mode, S14 三): a flight under
   * way is dropped with where it was going, so the next zoom step starts from here.
   * @param camera - where the camera goes.
   */
  jumpTo(camera: Camera): void {
    this.cancelFlight()
    this.landingZoom = undefined
    this.camera.set(camera)
  }

  private flyAroundCenter(zoom: number): void {
    const from = this.camera.getSnapshot()
    const area = this.area.getSnapshot()
    const middle = { x: area.width / 2, y: area.height / 2 }
    this.fly(zoomAroundCenter(from, area, zoom), worldPointAt(from, middle), undefined)
  }

  /**
   * Fly to a camera, or jump there with reduced motion.
   * @param to - the camera to end on.
   * @param anchor - the world point the flight aims at.
   * @param targetCardId - the card aimed at; only those may take the far path.
   */
  private fly(to: Camera, anchor: Point, targetCardId: CardId | undefined): void {
    this.cancelFlight()
    const from = this.camera.getSnapshot()
    if (this.options.motion.isReduced()) {
      this.camera.set(to)
      this.jumps.set(this.jumps.getSnapshot() + 1)
      return
    }
    const panOnly = this.options.extent().mode !== 'free'
    const flight = planFlight({ from, to, anchor, area: this.area.getSnapshot(), toCard: targetCardId !== undefined, panOnly })
    const path = Array.from({ length: FLIGHT_PATH_STEPS + 1 }, (_, step) => flight.at(step / FLIGHT_PATH_STEPS))
    const playing: Playing = {
      flight, path, startedAt: this.options.motion.now(), targetCardId, to, cancelFrame: () => {}, hasChangedTier: false,
    }
    this.playing = playing
    this.step(playing, playing.startedAt)
  }

  private step(playing: Playing, now: number): void {
    if (this.playing !== playing) return
    const { flight } = playing
    const elapsed = (now - playing.startedAt) / flight.durationMs
    // A flight with no length to it (nothing to move across) lands at once.
    const progress = Number.isFinite(elapsed) ? Math.min(1, elapsed) : 1
    this.camera.set(flight.at(progress))
    if (!playing.hasChangedTier && progress >= flight.tierAt) {
      playing.hasChangedTier = true
      this.tier.set(zoomTier(playing.to.zoom, this.tier.getSnapshot()))
    }
    if (progress >= 1) {
      this.playing = undefined
      this.landingZoom = undefined
      this.flight.set(undefined)
      this.updateTier()
      return
    }
    const isFocusShown = progress >= flight.focusAt
    const shown = this.flight.getSnapshot()
    const dimsOthers = flight.dimsOthers && !isFocusShown
    if (shown?.isFocusShown !== isFocusShown || shown.dimsOthers !== dimsOthers || shown.targetCardId !== playing.targetCardId) {
      this.flight.set({ targetCardId: playing.targetCardId, dimsOthers, isFocusShown, path: playing.path })
    }
    playing.cancelFrame = this.options.motion.frame((next) => { this.step(playing, next) })
  }

  private updateTier(): void {
    this.tier.set(zoomTier(this.camera.getSnapshot().zoom, this.tier.getSnapshot()))
  }
}
