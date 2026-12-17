/**
 * The canvas range (S14 画布模式规格 第八节): how far a canvas grows and whether its camera zooms. The mode is the
 * canvas's state, owned by the canvas modes (开发员乙, 乙7); cards are placed, dragged and resized only inside the
 * bounds. Card positions are stored once, as on the unlimited canvas; the bounds never change them on their own.
 * @module
 */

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
}

/** The unlimited canvas, the default: no bound on any side. */
export const FREE_EXTENT: CanvasExtent = { mode: 'free', bounds: {} }
