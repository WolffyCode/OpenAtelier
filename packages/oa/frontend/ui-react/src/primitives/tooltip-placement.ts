/** Adapted from DeepSeek Harness (MIT), packages/client/ui-primitives/src/client/tooltip-placement.ts. */
export type TooltipSide = 'right' | 'left' | 'bottom' | 'top'

interface Placement {
  anchor: { left: number; right: number; top: number; bottom: number }
  width: number
  height: number
  viewportWidth: number
  viewportHeight: number
  side: TooltipSide
}

const gap = 6
const viewportMargin = 12
const opposite: Record<TooltipSide, TooltipSide> = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' }

/**
 * Prefers the side asked for, then the opposite one, then the two across, none of which covers the anchor.
 *
 * @returns The corner of the bubble. Without a side that fits, it is kept within the viewport and can cover the anchor.
 */
export function placeTooltip({ anchor, viewportWidth, viewportHeight, side, ...bubble }: Placement) {
  const right = viewportWidth - viewportMargin
  const bottom = viewportHeight - viewportMargin
  const width = Math.min(bubble.width, Math.max(0, right - viewportMargin))
  const height = Math.min(bubble.height, Math.max(0, bottom - viewportMargin))
  const withinX = (left: number) => Math.max(viewportMargin, Math.min(left, right - width))
  const withinY = (top: number) => Math.max(viewportMargin, Math.min(top, bottom - height))
  const middleX = withinX((anchor.left + anchor.right - width) / 2)
  const middleY = withinY((anchor.top + anchor.bottom - height) / 2)
  const places = {
    right: { left: anchor.right + gap, top: middleY },
    left: { left: anchor.left - gap - width, top: middleY },
    bottom: { left: middleX, top: anchor.bottom + gap },
    top: { left: middleX, top: anchor.top - gap - height },
  }
  const isBeside = side === 'right' || side === 'left'
  const across: TooltipSide[] = isBeside ? ['bottom', 'top'] : ['right', 'left']
  const fitting = [side, opposite[side], ...across].find((candidate) => {
    const { left, top } = places[candidate]
    return left >= viewportMargin && top >= viewportMargin && left + width <= right && top + height <= bottom
  })
  if (fitting) return places[fitting]
  return { left: withinX(places[side].left), top: withinY(places[side].top) }
}
