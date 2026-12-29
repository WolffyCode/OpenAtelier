/**
 * The canvas range (S14 画布模式规格 第八节): how far a canvas grows and whether its camera zooms. The mode is the
 * canvas's state, owned by the canvas modes (开发员乙, 乙7); cards are placed, dragged and resized only inside the
 * bounds. Card positions are stored once, as on the unlimited canvas; the bounds never change them on their own.
 * @module
 */
import type { Camera, WorldRect } from './layout/world.ts'
import type { ScreenRect, StoredExtent } from './types.ts'

/** 无限画布、向右扩展、向下扩展、固定一屏. */
export type CanvasMode = 'free' | 'right' | 'down' | 'fixed'

/** World coordinates of the range's edges; a side left out is unbounded, the way the canvas grows. */
export interface CanvasBounds {
  readonly left?: number
  readonly top?: number
  readonly right?: number
  readonly bottom?: number
}

/** A canvas's mode and the range it gives. */
export interface CanvasExtent {
  readonly mode: CanvasMode
  readonly bounds: CanvasBounds
  /** The range the cards were laid out in, set when the mode was switched to; the bounds may have grown or shrunk since. */
  readonly base?: CanvasBounds
}

/** The unlimited canvas, the default: no bound on any side. */
export const FREE_EXTENT: CanvasExtent = { mode: 'free', bounds: {} }

/** The size of the card area, in screen pixels at 100%: a bounded range is as big as it. */
export interface CardAreaSize {
  readonly w: number
  readonly h: number
}

/**
 * A canvas's extent: unlimited without a stored range; otherwise the stored range's top-left corner and the size of
 * the card area now, on the sides its mode bounds (S14 二: the range follows the window and the bars).
 * @param stored - the canvas record's range, if any.
 * @param size - the card area's size now.
 * @returns the extent.
 */
export function extentOf(stored: StoredExtent | undefined, size: CardAreaSize): CanvasExtent {
  if (stored === undefined) return FREE_EXTENT
  const { mode, base } = stored
  const left = base.left ?? 0
  const top = base.top ?? 0
  const across = { left, right: left + size.w }
  const down = { top, bottom: top + size.h }
  if (mode === 'right') return { mode, bounds: { left, ...down }, base }
  if (mode === 'down') return { mode, bounds: { ...across, top }, base }
  return { mode, bounds: { ...across, ...down }, base }
}

/**
 * The range a canvas takes when switched to a bounded mode (S14 二), with the camera already at 100%: the card area in
 * sight, reaching back on a growing canvas to the leftmost (right) or topmost (down) card.
 * @param mode - the bounded mode.
 * @param camera - the camera at 100%.
 * @param cardArea - the card area on the screen.
 * @param cards - the cards on the canvas.
 * @returns the range, in world coordinates.
 */
export function baseFor(
  mode: Exclude<CanvasMode, 'free'>, camera: Camera, cardArea: ScreenRect, cards: readonly WorldRect[],
): CanvasBounds {
  const left = camera.x + cardArea.x
  const top = camera.y + cardArea.y
  const right = left + cardArea.w
  const bottom = top + cardArea.h
  if (mode === 'right') return { left: Math.min(left, ...cards.map(card => card.x)), top, bottom }
  if (mode === 'down') return { left, right, top: Math.min(top, ...cards.map(card => card.y)) }
  return { left, top, right, bottom }
}

/**
 * The camera a bounded canvas allows (S14 四、五): 100%; the card area's left on the range's left and its top on the
 * range's top, except along the way the canvas grows, where it goes on but not back past the range's start. On the
 * unlimited canvas any camera.
 * @param camera - the camera wanted.
 * @param extent - the canvas's extent.
 * @param cardArea - the card area on the screen.
 * @returns the camera allowed.
 */
export function cameraInExtent(camera: Camera, extent: CanvasExtent, cardArea: ScreenRect): Camera {
  if (extent.mode === 'free') return camera
  const lockedX = (extent.bounds.left ?? 0) - cardArea.x
  const lockedY = (extent.bounds.top ?? 0) - cardArea.y
  const x = extent.mode === 'right' ? Math.max(camera.x, lockedX) : lockedX
  const y = extent.mode === 'down' ? Math.max(camera.y, lockedY) : lockedY
  if (camera.x === x && camera.y === y && camera.zoom === 1) return camera
  return { x, y, zoom: 1 }
}
