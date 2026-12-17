/**
 * Where a popup from a card head or a tab opens and how tall it may grow (卡片实现规格 18, after 1.x's linkage panel
 * placement): below its anchor when it fits, else above, else on the roomier side capped to that room; on the preferred
 * side of the anchor when it fits, else the other side, else held inside the area. The linkage panel, the narrow card's
 * 「⋯」 and the close confirmation use it; menus go through the shared context menu, which places itself.
 * @module
 */

/** Distance a popup keeps from the edges of its area. */
const AREA_MARGIN = 8
/** Distance the beak keeps from the popup's left and right edges. */
const BEAK_INSET = 16

/** A rectangle in the area's pixels. */
export interface PopupAnchor {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/** `end`: right edge on the anchor's right edge, growing leftwards; `start`: left edge on its left edge, rightwards. */
export type PopupSide = 'end' | 'start'

/** Where the popup went and how large it may be. */
export interface PopupPlacement {
  readonly left: number
  readonly top: number
  readonly width: number
  /** The room on the chosen side; the popup scrolls (or its list does) past this. */
  readonly maxHeight: number
  readonly vertical: 'below' | 'above'
  /** The side it opened on, or `clamped` when neither fitted and it is held inside the area. */
  readonly horizontal: PopupSide | 'clamped'
  /** The beak's centre from the popup's left edge, under the anchor's middle as far as the popup allows. */
  readonly beakX: number
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high)
}

/**
 * Place a popup by its anchor.
 * @param anchor - what it opens from; a pointer position is a rectangle of no size.
 * @param natural - its size when nothing limits it.
 * @param area - the area it must stay in (the window).
 * @param options - the side it prefers and its distance from the anchor.
 * @returns its position, width, room and beak.
 */
export function placePopup(
  anchor: PopupAnchor,
  natural: { readonly width: number; readonly height: number },
  area: { readonly width: number; readonly height: number },
  options: { readonly prefer: PopupSide; readonly gap: number },
): PopupPlacement {
  const width = Math.min(natural.width, area.width - 2 * AREA_MARGIN)
  const roomBelow = area.height - anchor.bottom - options.gap - AREA_MARGIN
  const roomAbove = anchor.top - options.gap - AREA_MARGIN
  const fitsBelow = natural.height <= roomBelow
  const fitsAbove = natural.height <= roomAbove
  const isBelowRoomier = roomBelow >= roomAbove
  const vertical = fitsBelow || (!fitsAbove && isBelowRoomier) ? 'below' : 'above'
  const maxHeight = vertical === 'below' ? roomBelow : roomAbove
  const height = Math.min(natural.height, maxHeight)
  const top = vertical === 'below' ? anchor.bottom + options.gap : anchor.top - options.gap - height

  const leftBySide: Record<PopupSide, number> = { end: anchor.right - width, start: anchor.left }
  const sidesInOrder: readonly PopupSide[] = options.prefer === 'end' ? ['end', 'start'] : ['start', 'end']
  const maxLeft = area.width - AREA_MARGIN - width
  const fittingSide = sidesInOrder.find(side => leftBySide[side] >= AREA_MARGIN && leftBySide[side] <= maxLeft)
  const left = fittingSide === undefined
    ? clamp(leftBySide[options.prefer], AREA_MARGIN, maxLeft)
    : leftBySide[fittingSide]
  const anchorMiddle = (anchor.left + anchor.right) / 2
  const beakX = clamp(anchorMiddle - left, BEAK_INSET, width - BEAK_INSET)
  return { left, top, width, maxHeight, vertical, horizontal: fittingSide ?? 'clamped', beakX }
}
