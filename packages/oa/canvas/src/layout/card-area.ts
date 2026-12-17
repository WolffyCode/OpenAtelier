/**
 * The card area (S14 二): where cards are laid out on a bounded canvas — the canvas area less the bars that have
 * buttons, 12 more in from each of those sides, and 46 down from the top (the top row's buttons end at 34, then 12).
 * @module
 */
import type { AreaInsets, AreaSize } from './world.ts'
import type { ScreenRect } from '../types.ts'

/** Room kept from the bars and the window's edges (S14 二). */
const CARD_AREA_GAP_PX = 12
/** Where the top row's buttons end: 28 high, centered in its 40 (S11 1.2). */
const TOP_ROW_BUTTONS_BOTTOM_PX = 34

/**
 * The card area of a canvas area.
 * @param area - the canvas area's size.
 * @param insets - what the bars take of each edge.
 * @returns the card area in screen pixels relative to the canvas area, at least one pixel each way.
 */
export function cardAreaOf(area: AreaSize, insets: AreaInsets): ScreenRect {
  const left = insets.left + CARD_AREA_GAP_PX
  const top = TOP_ROW_BUTTONS_BOTTOM_PX + CARD_AREA_GAP_PX
  const right = area.width - insets.right - CARD_AREA_GAP_PX
  const bottom = area.height - insets.bottom - CARD_AREA_GAP_PX
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) }
}
