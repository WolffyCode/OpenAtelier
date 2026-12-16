/**
 * The camera of one canvas on this device (0310 §3.2): kept in `localStorage` under
 * `openatelier.canvas.camera.<canvasId>`. Panning changes it on every pointer move, so it is written once the camera
 * has rested for a moment, and once more when the canvas unmounts.
 * @module
 */
import { z } from 'zod'
import { clampZoom, HOME_CAMERA, type Camera } from '../layout/world.ts'
import type { CanvasId } from '../types.ts'
import { ValueSource } from './observable.ts'

const KEY_PREFIX = 'openatelier.canvas.camera.'
const SAVE_DELAY_MS = 250
const cameraSchema = z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() })

/** Where the camera is kept: `localStorage` in the window, a fake in tests. */
export type CameraStorage = Pick<Storage, 'getItem' | 'setItem'>

function sameCamera(left: Camera, right: Camera): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom
}

function storedCamera(storage: CameraStorage, key: string): Camera {
  const text = storage.getItem(key)
  if (text === null) return HOME_CAMERA
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    // A camera that does not parse is only a view position; starting at home loses nothing else.
    console.warn('canvas: the saved camera is not JSON, starting at home', error)
    return HOME_CAMERA
  }
  const parsed = cameraSchema.safeParse(value)
  return parsed.success ? { ...parsed.data, zoom: clampZoom(parsed.data.zoom) } : HOME_CAMERA
}

/** The persisted camera of one canvas. */
export class CameraStore extends ValueSource<Camera> {
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly key: string
  private readonly release: () => void

  /**
   * @param canvasId - the canvas.
   * @param storage - where the camera is kept.
   */
  constructor(canvasId: CanvasId, private readonly storage: CameraStorage) {
    const key = `${KEY_PREFIX}${canvasId}`
    super(storedCamera(storage, key), sameCamera)
    this.key = key
    this.release = this.subscribe(() => { this.schedule() })
  }

  /** Write the camera now and stop following it. */
  dispose(): void {
    this.release()
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.save()
  }

  private schedule(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.save()
    }, SAVE_DELAY_MS)
  }

  private save(): void {
    try {
      this.storage.setItem(this.key, JSON.stringify(this.getSnapshot()))
    } catch (error) {
      // A full or blocked storage only loses the view position for the next start.
      console.warn('canvas: the camera could not be saved', error)
    }
  }
}
