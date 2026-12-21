/** Hit testing uses the rendered button boxes, including their overhang and any scrolling. @module */
import type { BarEdge, BarSegment } from '../contract.ts'
import type { BarSpot } from './bar-layout.ts'

const SCROLL_EDGE = 20
const STEP = 6
const FIRST_LINE = 18
const CROSS_PAD = 4
export interface PreviewHit {
  readonly spot: BarSpot
  readonly line: number
  readonly zone: HTMLElement
  readonly scroll: number
}

function hitZone(zone: HTMLElement, x: number, y: number, moving: string): PreviewHit | undefined {
  const edge = zone.dataset.zone as BarEdge
  const horizontal = edge === 'top' || edge === 'bottom'
  const box = zone.getBoundingClientRect()
  const position = horizontal ? x - box.left : y - box.top
  const length = horizontal ? box.width : box.height
  const cross = horizontal ? y - box.top : x - box.left
  const thickness = horizontal ? box.height : box.width
  if (position < 0 || position > length || cross < -CROSS_PAD || cross > thickness + CROSS_PAD) return undefined
  const midpoint = position > length / 2 ? 'end' : 'start'
  const under = [...zone.querySelectorAll<HTMLElement>('[data-button]')].find((button) => {
    const rect = button.getBoundingClientRect()
    return horizontal ? x >= rect.left && x <= rect.right : y >= rect.top && y <= rect.bottom
  })
  const segment = (zone.dataset.segment ?? under?.dataset.part ?? midpoint) as BarSegment
  const others = [...zone.querySelectorAll<HTMLElement>('[data-button]')].filter(
    button => button.dataset.part === segment && button.dataset.button !== moving,
  )
  const bounds = others.map((button) => {
    const rect = button.getBoundingClientRect()
    return horizontal ? [rect.left - box.left, rect.right - box.left] as const : [rect.top - box.top, rect.bottom - box.top] as const
  })
  const index = bounds.filter(([from, to]) => position > (from + to) / 2).length
  const emptyLine = segment === 'start' ? FIRST_LINE : length - FIRST_LINE
  const line = bounds[index]?.[0] ?? bounds[index - 1]?.[1] ?? emptyLine
  let scroll = 0
  if (position < SCROLL_EDGE) scroll = -STEP
  else if (position > length - SCROLL_EDGE) scroll = STEP
  return { zone: zone.querySelector<HTMLElement>('[data-run]') ?? zone, spot: { edge, segment, index }, line: Math.max(1, Math.min(length - 1, line)), scroll }
}

/**
 * @param root - this dialog, never the live bars behind it.
 * @param x - pointer client X.
 * @param y - pointer client Y.
 * @param moving - registration being moved.
 * @returns a visible index with the dragged button excluded.
 */
export function previewHit(root: HTMLElement, x: number, y: number, moving: string): PreviewHit | undefined {
  const parent = root.closest<HTMLElement>('[data-zone]')
  const zones = parent ? [parent] : root.querySelectorAll<HTMLElement>('[data-zone]')
  for (const zone of zones) {
    const hit = hitZone(zone, x, y, moving)
    if (hit) return hit
  }
  return undefined
}
