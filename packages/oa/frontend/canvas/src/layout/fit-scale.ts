/**
 * Cards on a range that follows the window, drawn to scale (S14 画布模式规格 五, 图 13): the stored places stay as they
 * were laid out for the range then (its base), and each card is drawn at the place and size the current range gives
 * them, scaled along the axes the range bounds, never bigger than stored and never smaller than the least card.
 * Dragging the window back draws them as stored again: the scale is only read, never written.
 * @module
 */
import type { CanvasBounds } from '../extent.ts'
import type { Extent, WorldRect } from './world.ts'

/** One axis of the scale: the base's and the current range's starts, and how much the range shrank. */
export interface AxisScale {
  readonly baseStart: number
  readonly start: number
  /** Current length over base length, at most 1. */
  readonly ratio: number
}

/** How stored places map to drawn ones, axis by axis. */
export interface FitScale {
  readonly across: AxisScale
  readonly down: AxisScale
}

const SAME_AXIS: AxisScale = { baseStart: 0, start: 0, ratio: 1 }

/** Stored places drawn as they are: no base, or no axis bounded on both sides. */
export const SAME_SCALE: FitScale = { across: SAME_AXIS, down: SAME_AXIS }

function axisScaleOf(
  baseStart: number | undefined, baseEnd: number | undefined, start: number | undefined, end: number | undefined,
): AxisScale {
  if (baseStart === undefined || baseEnd === undefined || start === undefined || end === undefined) return SAME_AXIS
  const baseLength = baseEnd - baseStart
  if (baseLength <= 0) return SAME_AXIS
  return { baseStart, start, ratio: Math.min(1, (end - start) / baseLength) }
}

/**
 * The scale of a range against the range the stored places were laid out for.
 * @param base - the range the stored places were laid out for; undefined when they were not laid out for one.
 * @param bounds - the current range.
 * @returns one scale per axis bounded on both sides in both; the same scale elsewhere.
 */
export function fitScaleOf(base: CanvasBounds | undefined, bounds: CanvasBounds): FitScale {
  if (base === undefined) return SAME_SCALE
  return {
    across: axisScaleOf(base.left, base.right, bounds.left, bounds.right),
    down: axisScaleOf(base.top, base.bottom, bounds.top, bounds.bottom),
  }
}

/**
 * Where a stored card is drawn: its place and size scaled, its size no smaller than the least card's.
 * @param stored - the stored rectangle.
 * @param scale - the range's scale.
 * @param least - the least size the card may be drawn at.
 * @returns the drawn rectangle.
 */
export function shownRectOf(stored: WorldRect, scale: FitScale, least: Extent): WorldRect {
  const { across, down } = scale
  return {
    x: across.start + (stored.x - across.baseStart) * across.ratio,
    y: down.start + (stored.y - down.baseStart) * down.ratio,
    w: across.ratio === 1 ? stored.w : Math.max(least.w, stored.w * across.ratio),
    h: down.ratio === 1 ? stored.h : Math.max(least.h, stored.h * down.ratio),
  }
}

/**
 * Where a drawn place is stored: the inverse of {@link shownRectOf} for the fields given, as a drag or a resize writes
 * only the sides it moved.
 * @param shown - the drawn fields.
 * @param scale - the range's scale.
 * @returns the same fields as stored.
 */
export function storedFieldsOf(shown: Partial<WorldRect>, scale: FitScale): Partial<WorldRect> {
  const { across, down } = scale
  return {
    ...shown.x === undefined ? {} : { x: across.baseStart + (shown.x - across.start) / across.ratio },
    ...shown.y === undefined ? {} : { y: down.baseStart + (shown.y - down.start) / down.ratio },
    ...shown.w === undefined ? {} : { w: shown.w / across.ratio },
    ...shown.h === undefined ? {} : { h: shown.h / down.ratio },
  }
}
