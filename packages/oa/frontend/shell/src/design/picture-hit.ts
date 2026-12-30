import type { BarEdge, BarSegment, BarSpot } from '../bar-layout.ts'
import { isSide } from '../bar-layout.ts'

/** How far beside a place still counts as on it. */
const SIDE_REACH_PX = 6
/** How far from a button the line is where no other button is on that side. */
const LINE_GAP_PX = 2

/** Where an icon let go here would go in, and where the line saying so is, from the start of the place. */
export interface PictureHit { readonly spot: BarSpot; readonly line: number }

function hitPlace(place: HTMLElement, x: number, y: number, moving: string): PictureHit | undefined {
  const edge = place.dataset.edge as BarEdge
  const segment = place.dataset.segment as BarSegment
  const box = place.getBoundingClientRect()
  const isUpright = isSide(edge)
  const [along, length] = isUpright ? [y - box.top, box.height] : [x - box.left, box.width]
  const [across, thickness] = isUpright ? [x - box.left, box.width] : [y - box.top, box.height]
  const isOver = along >= 0 && along <= length && across >= -SIDE_REACH_PX && across <= thickness + SIDE_REACH_PX
  if (!isOver) return
  const others = [...place.querySelectorAll<HTMLElement>('[data-button]')].filter(button => button.dataset.button !== moving)
    .map((button) => {
      const rect = button.getBoundingClientRect()
      const [from, to] = isUpright ? [rect.top - box.top, rect.bottom - box.top] : [rect.left - box.left, rect.right - box.left]
      return { id: button.dataset.button!, from, to }
    })
  const next = others.findIndex(({ from, to }) => along <= (from + to) / 2)
  if (next < 0) {
    const last = others.at(-1)
    return { spot: { edge, segment }, line: last ? last.to + LINE_GAP_PX : length / 2 }
  }
  const { id, from } = others[next]!
  const previous = others[next - 1]
  // Crowded icons draw closer, so the middle of the gap is measured.
  return { spot: { edge, segment, before: id }, line: previous ? (previous.to + from) / 2 : from - LINE_GAP_PX }
}

/**
 * Where the pointer would put an icon, read from what is drawn.
 * @param root - The editor, never the window's own bars behind it.
 * @param moving - The icon being put, which does not count among the others.
 * @returns Nothing off every bar.
 */
export function pictureHit(root: HTMLElement, x: number, y: number, moving: string): PictureHit | undefined {
  for (const place of root.querySelectorAll<HTMLElement>('[data-segment]')) {
    const hit = hitPlace(place, x, y, moving)
    if (hit) return hit
  }
}
