/** Where the pointer is among the places of the bar editor, read from the boxes drawn. @module */
import type { BarEdge, BarSegment } from '../contract.ts'
import type { EditorSpot } from './bar-editor-model.ts'

/** How far beside a place still counts as on it. */
const SIDE_REACH_PX = 6

/** Where an icon let go here would go in, and where the line saying so is, from the start of the place. */
export interface PreviewHit {
  readonly spot: EditorSpot
  readonly line: number
}

/** How far from a button the line is where no other button is on that side. */
const LINE_GAP_PX = 2

function hitPlace(place: HTMLElement, x: number, y: number, moving: string): PreviewHit | undefined {
  const edge = place.dataset.edge as BarEdge
  const segment = place.dataset.segment as BarSegment
  const isCrossBar = edge === 'top' || edge === 'bottom'
  const box = place.getBoundingClientRect()
  const [along, length] = isCrossBar ? [x - box.left, box.width] : [y - box.top, box.height]
  const [across, thickness] = isCrossBar ? [y - box.top, box.height] : [x - box.left, box.width]
  const isOver = along >= 0 && along <= length && across >= -SIDE_REACH_PX && across <= thickness + SIDE_REACH_PX
  if (!isOver) return undefined
  const others = [...place.querySelectorAll<HTMLElement>('[data-button]')]
    .filter(button => button.dataset.button !== moving)
    .map((button) => {
      const rect = button.getBoundingClientRect()
      const [from, to] = isCrossBar ? [rect.left - box.left, rect.right - box.left] : [rect.top - box.top, rect.bottom - box.top]
      return { id: button.dataset.button, from, to }
    })
  const next = others.find(({ from, to }) => along <= (from + to) / 2)
  const last = others.at(-1)
  if (next !== undefined) {
    const previous = others[others.indexOf(next) - 1]
    // Crowded icons draw closer, so the middle of the gap is measured.
    const line = previous === undefined ? next.from - LINE_GAP_PX : (previous.to + next.from) / 2
    return { spot: { edge, segment, before: next.id }, line }
  }
  return { spot: { edge, segment, before: undefined }, line: last === undefined ? length / 2 : last.to + LINE_GAP_PX }
}

/**
 * Where the pointer would put an icon.
 * @param root - the editor, never the window's own bars behind it.
 * @param x - the pointer, from the left of the window.
 * @param y - the pointer, from its top.
 * @param moving - the icon being put, which does not count among the others.
 * @returns the place and what it goes before; undefined off every bar.
 */
export function previewHit(root: HTMLElement, x: number, y: number, moving: string): PreviewHit | undefined {
  for (const place of root.querySelectorAll<HTMLElement>('[data-segment]')) {
    const hit = hitPlace(place, x, y, moving)
    if (hit !== undefined) return hit
  }
  return undefined
}
