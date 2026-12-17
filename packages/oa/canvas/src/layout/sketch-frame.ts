/**
 * The part of the world a small sketch of a mode switch shows (S14 图 08): everything it draws, with room around, at
 * the sketch's own shape.
 * @module
 */
import type { CanvasBounds } from '../extent.ts'
import { boundsOf, type WorldRect } from './world.ts'

/** Room kept around what the sketch draws, as a share of its larger side. */
const ROOM_SHARE = 0.06

/**
 * The world rectangle a sketch shows.
 * @param rects - what it draws: the window, the cards where they are and where they go.
 * @param aspect - the sketch's width over its height.
 * @returns the rectangle, centred on what is drawn, with room around and the sketch's shape.
 */
export function sketchFrameOf(rects: readonly WorldRect[], aspect: number): WorldRect {
  const drawn = boundsOf(rects) ?? { x: 0, y: 0, w: aspect, h: 1 }
  const room = Math.max(drawn.w, drawn.h) * ROOM_SHARE
  const roomy = { w: drawn.w + room * 2, h: drawn.h + room * 2 }
  const w = Math.max(roomy.w, roomy.h * aspect)
  const h = w / aspect
  return { x: drawn.x + drawn.w / 2 - w / 2, y: drawn.y + drawn.h / 2 - h / 2, w, h }
}

/**
 * A range as a rectangle on a sketch: its open sides run past the frame's edges.
 * @param bounds - the range.
 * @param frame - what the sketch shows.
 * @returns the rectangle.
 */
export function rangeInFrame(bounds: CanvasBounds, frame: WorldRect): WorldRect {
  const past = Math.max(frame.w, frame.h)
  const left = bounds.left ?? frame.x - past
  const top = bounds.top ?? frame.y - past
  const right = bounds.right ?? frame.x + frame.w + past
  const bottom = bounds.bottom ?? frame.y + frame.h + past
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/**
 * A rectangle as an SVG path, clockwise: two of them in one even-odd path cut the inner one out of the outer.
 * @param rect - the rectangle.
 * @returns the path data.
 */
export function rectPath(rect: WorldRect): string {
  return `M${String(rect.x)} ${String(rect.y)}h${String(rect.w)}v${String(rect.h)}h${String(-rect.w)}z`
}
