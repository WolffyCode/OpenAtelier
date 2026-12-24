/**
 * The camera of the canvas shown, and where each canvas was left (S13 §11). Every window moves its own camera; a
 * canvas's record keeps the camera and the focused card it was left with, on the Host, so the next window that shows
 * it, a restart and a restore come back to it. The view is written when the window stops showing the canvas, when it
 * hides or closes, and once the camera has rested for a moment; panning changes the camera on every pointer move.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { clampZoom, HOME_CAMERA, type Camera } from '../layout/world.ts'
import type { CanvasId, CanvasRecord, CanvasView, CardId } from '../types.ts'
import { ValueSource } from './observable.ts'
import type { CanvasRecords } from './records.ts'

/** How long the camera rests before where it is gets written (owner, 12-17). */
const SAVE_DELAY_MS = 1000

/** What the store keeps and reads. */
export interface CameraStoreOptions {
  /** The camera of this window: the store sets it to where each canvas it shows was left. */
  readonly camera: ValueSource<Camera>
  /** The canvas this window shows. */
  readonly canvas: HostObservable<CanvasId>
  readonly records: CanvasRecords
  /** The card that has the focus on a canvas, shown or not; read whenever the view is written. */
  readonly focusedCardOn: (canvasId: CanvasId) => CardId | undefined
}

function sameCamera(left: CanvasView['camera'], right: CanvasView['camera']): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom
}

function sameView(left: CanvasView | undefined, right: CanvasView): boolean {
  return left !== undefined && sameCamera(left.camera, right.camera) && left.focusCardId === right.focusCardId
}

/**
 * Where a canvas was left.
 * @param canvas - the canvas, if there is one.
 * @returns its camera; the home camera for a canvas no window has shown.
 */
export function leftCameraOf(canvas: CanvasRecord | undefined): Camera {
  const camera = canvas?.view?.camera
  if (camera === undefined) return HOME_CAMERA
  return { x: camera.x, y: camera.y, zoom: clampZoom(camera.zoom) }
}

/** Keeps where each canvas was left, and shows it again: each canvas keeps its own camera (C7). */
export class CameraStore {
  private timer: ReturnType<typeof setTimeout> | undefined
  private shownId: CanvasId
  private readonly releases: readonly (() => void)[]

  /** @param options - the camera, the canvas shown, the records, and the focus on each canvas. */
  constructor(private readonly options: CameraStoreOptions) {
    const { camera, canvas } = options
    this.shownId = canvas.getSnapshot()
    camera.set(this.leftCamera(this.shownId))
    this.releases = [
      camera.subscribe(() => { this.schedule() }),
      canvas.subscribe(() => { this.showCanvas(canvas.getSnapshot()) }),
    ]
  }

  /**
   * A camera source for this window, compared by value so an equal camera is not a move.
   * @returns the source, at home until a store shows a canvas in it.
   */
  static source(): ValueSource<Camera> {
    return new ValueSource<Camera>(HOME_CAMERA, sameCamera)
  }

  /** Write where the canvas shown is now: the window hides or closes. */
  flush(): void {
    this.cancelTimer()
    this.save(this.shownId)
  }

  /** Write the view now and stop following. */
  dispose(): void {
    for (const release of this.releases) release()
    this.flush()
  }

  private showCanvas(canvasId: CanvasId): void {
    if (canvasId === this.shownId) return
    this.flush()
    this.shownId = canvasId
    this.options.camera.set(this.leftCamera(canvasId))
    // Showing the camera the canvas was left at is not a move; nothing needs writing.
    this.cancelTimer()
  }

  private leftCamera(canvasId: CanvasId): Camera {
    return leftCameraOf(this.options.records.getSnapshot().canvases.get(canvasId))
  }

  private schedule(): void {
    this.cancelTimer()
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.save(this.shownId)
    }, SAVE_DELAY_MS)
  }

  private cancelTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private save(canvasId: CanvasId): void {
    const { records, focusedCardOn } = this.options
    const stored = records.getSnapshot().canvases.get(canvasId)
    if (stored === undefined) return
    const { x, y, zoom } = this.options.camera.getSnapshot()
    const focusCardId = focusedCardOn(canvasId)
    const view: CanvasView = focusCardId === undefined ? { camera: { x, y, zoom } } : { camera: { x, y, zoom }, focusCardId }
    if (sameView(stored.view, view)) return
    records.write([{ type: 'canvas-patch', id: canvasId, fields: { view } }]).catch((error: unknown) => {
      // Only where the canvas was left is lost: the next window starts it at the camera written before.
      console.warn('canvas: where the canvas was left could not be saved', error)
    })
  }
}
