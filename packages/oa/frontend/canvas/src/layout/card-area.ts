/**
 * The card area (S14 二): where cards are laid out on a bounded canvas — on each edge with a bar, up to the line the bar
 * cuts cards at, 4 past its buttons (S11 1.3); on an edge without one, 12 in from the window's edge (owner 2026-12-19:
 * 栏边缝隙大，对齐到裁线).
 * @module
 */
import type { AreaInsets, AreaSize } from './world.ts'
import type { ScreenRect } from '../types.ts'

/** Room kept from a window edge without a bar (S14 二). */
const CARD_AREA_GAP_PX = 12

/**
 * The card area of a canvas area.
 * @param area - the canvas area's size.
 * @param clip - where the bars cut cards, from each window edge (`ctx.barInsets` `clip`); 0 on an edge without a bar.
 * @returns the card area in screen pixels relative to the canvas area, at least one pixel each way.
 */
export function cardAreaOf(area: AreaSize, clip: AreaInsets): ScreenRect {
  const edge = (line: number) => line > 0 ? line : CARD_AREA_GAP_PX
  const left = edge(clip.left)
  const top = edge(clip.top)
  const right = area.width - edge(clip.right)
  const bottom = area.height - edge(clip.bottom)
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) }
}
