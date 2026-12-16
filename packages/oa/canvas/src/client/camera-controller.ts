/**
 * The camera of one window (0310 §6.2, spec「交互规则 · 手势」「缩放三档」): where it looks, the canvas area, and every
 * move of it — panning, ⌘ + wheel and pinch zooming, key and menu zoom steps, 100%, framing all cards and bringing a
 * card into view. Moves that glide count in {@link CameraController.glides}; the stage draws them.
 * @module
 */
import {
  cameraFitting, cameraRevealing, nextZoomStep, wheelZoomedCamera, zoomAroundCenter, zoomTier, type WheelDelta, type WheelZoom,
  type ZoomTier,
} from '../layout/camera.ts'
import {
  ACTUAL_SIZE, pannedCamera, viewportOf, worldPointAt, type AreaSize, type Camera, type Point, type WorldRect,
} from '../layout/world.ts'
import { ValueSource } from './observable.ts'

/** What the camera reads of the canvas besides itself. */
export interface CameraControllerOptions {
  /** This window's camera. */
  readonly camera: ValueSource<Camera>
  /** The size of the canvas area. */
  readonly area: ValueSource<AreaSize>
  /** A maximized card covers the canvas; the camera under it stays put (spec 4-11). */
  readonly isLocked: () => boolean
  /** The cards in the world, pinned ones left out: what framing all cards frames. */
  readonly worldCards: () => readonly WorldRect[]
}

/** Reveal options: only a move the user asked for moves the camera (L7). */
export interface CameraRevealOptions {
  readonly userInitiated: boolean
}

/** The camera of one window and its moves. */
export class CameraController {
  readonly camera: ValueSource<Camera>
  readonly area: ValueSource<AreaSize>
  /**
   * Counts the camera moves that should glide rather than jump (演示页 applyView glide): a key or menu zoom, framing all
   * cards and bringing one into view. The stage animates the move that follows each count.
   */
  readonly glides = new ValueSource(0)
  /** The tier cards draw in at the camera's zoom (spec「缩放三档」). */
  readonly tier = new ValueSource<ZoomTier>('normal')
  private lastWheelZoom: WheelZoom | undefined

  /** @param options - the camera, the area and what the camera reads of the canvas. */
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
   * Pan by a pointer movement.
   * @param delta - screen pixels moved since the last call.
   */
  panBy(delta: Point): void {
    if (this.options.isLocked()) return
    this.camera.set(pannedCamera(this.camera.getSnapshot(), delta))
  }

  /**
   * Zoom by one ⌘ + wheel or pinch event.
   * @param wheel - the event's delta.
   * @param anchor - the pointer relative to the canvas area.
   */
  wheelZoom(wheel: WheelDelta, anchor: Point): void {
    if (this.options.isLocked()) return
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
   * Keep {@link tier} following the camera.
   * @returns stop following.
   */
  followZoomTier(): () => void {
    const update = (): void => { this.tier.set(zoomTier(this.camera.getSnapshot().zoom, this.tier.getSnapshot())) }
    update()
    return this.camera.subscribe(update)
  }

  /** The next camera move glides. */
  glideNext(): void {
    this.glides.set(this.glides.getSnapshot() + 1)
  }

  /**
   * Zoom one 10% step around the middle of the canvas area.
   * @param direction - 1 in, -1 out.
   */
  zoomStep(direction: 1 | -1): void {
    const current = this.camera.getSnapshot()
    this.glideNext()
    this.camera.set(zoomAroundCenter(current, this.area.getSnapshot(), nextZoomStep(current.zoom, direction)))
  }

  /** Back to 100% around the middle of the canvas area. */
  actualSize(): void {
    this.glideNext()
    this.camera.set(zoomAroundCenter(this.camera.getSnapshot(), this.area.getSnapshot(), ACTUAL_SIZE))
  }

  /** Frame every card in the world; with none, nothing moves. */
  fitAll(): void {
    const fitted = cameraFitting(this.options.worldCards(), this.area.getSnapshot())
    if (fitted === undefined) return
    this.glideNext()
    this.camera.set(fitted)
  }

  /**
   * Bring a world rectangle into view the way every opening does: no move when it shows whole, else the least move,
   * and back to 100% first when zoomed below readable.
   * @param rect - the rectangle, a card's.
   * @param options - only a move the user asked for moves the camera.
   */
  reveal(rect: WorldRect, options: CameraRevealOptions): void {
    if (!options.userInitiated) return
    this.camera.set(cameraRevealing(this.camera.getSnapshot(), rect, this.area.getSnapshot()))
  }
}
