/**
 * Keep the selected tab of a strip in sight. Only the strip itself scrolls: `scrollIntoView` would also scroll the
 * canvas stage, an `overflow: hidden` ancestor, and move the cards out from under the camera.
 * @module
 */

/** Room a tab scrolled into sight keeps on its left, and on its right where the next tab peeks out (卡片实现规格 4.3). */
export const REVEAL_ROOM = { left: 4, right: 22 } as const
/** How wide the strip fades out where it has more tabs: on the right, and on the left once scrolled (卡片实现规格 4.3). */
export const FADE_WIDTH = { left: 20, right: 28 } as const
/** A part of a tab nearer than this to an edge or a fade still counts as seen: measures are fractional. */
const SEEN_TOLERANCE = 0.5
/**
 * The least a selected tab shows: its icon, two characters and an ellipsis, and its ×. Below that the strip leaves the
 * header and every tab goes into 「⌄ n」, as it does on the narrowest card, 260 wide (卡片实现规格 4.4).
 */
export const SELECTED_TAB_LEAST_WIDTH = 90
/** Tab artwork and its close control, shared by the icons and the strip's minimum width. */
export const TAB_ICON_SIZE = { kind: 16, close: 14 } as const
/** A glyph tab still has room for its status at the corner. */
export const ICON_TAB_WIDTH = 30
/** The gap between adjacent tabs. */
export const TAB_GAP = 2
const EXPAND_MARGIN = 1
/** Icons shrink to one action cell before overflow takes a separate menu cell. */
export const TIGHT_ICON_WIDTH = 26

/**
 * Measure against the empty row, independent of the previous scroll mask and count.
 * @param room - space before placing the menu.
 * @param count - number of tabs on this strip.
 * @param compact - whether the others were icons at the last measurement.
 * @param selectedWidth - space for the selected title, marks and close action.
 * @returns whether to collapse the other titles and whether even icon tabs overflow.
 */
export function stripLayout(room: number, count: number, compact: boolean, selectedWidth: number) {
  const gaps = Math.max(0, count - 1) * TAB_GAP
  const others = Math.max(0, count - 1)
  const full = selectedWidth + others * SELECTED_TAB_LEAST_WIDTH + gaps
  const icons = selectedWidth + others * TIGHT_ICON_WIDTH + gaps
  return {
    compact: count > 1 && room < full + (compact ? EXPAND_MARGIN : 0),
    overflow: room < icons,
  }
}

/** A strip's scroll position and width, and one tab's place in it. */
export interface StripView {
  readonly scrollLeft: number
  readonly width: number
  readonly tabLeft: number
  readonly tabWidth: number
}

/**
 * Whether a strip is too narrow for a tab and the room around it: the tab then fills the strip by itself, flush and
 * without fades over it, and 「⌄ n」 holds the rest.
 * @param tabWidth - the tab's width.
 * @param stripWidth - the strip's width.
 * @returns whether the tab fills the strip.
 */
export function fillsStrip(tabWidth: number, stripWidth: number): boolean {
  return tabWidth + REVEAL_ROOM.left + REVEAL_ROOM.right > stripWidth
}

/**
 * The scroll position that shows the whole tab with room around it, moving as little as possible; a tab that fills
 * the strip shows flush.
 * @param view - the strip and the tab.
 * @returns the new `scrollLeft`.
 */
export function revealedScrollLeft(view: StripView): number {
  if (fillsStrip(view.tabWidth, view.width)) return view.tabLeft
  const shownFrom = view.tabLeft - REVEAL_ROOM.left
  const shownTo = view.tabLeft + view.tabWidth + REVEAL_ROOM.right
  if (shownFrom < view.scrollLeft) return Math.max(0, shownFrom)
  if (shownTo > view.scrollLeft + view.width) return shownTo - view.width
  return view.scrollLeft
}

/** Where a scrolled strip has more tabs out of sight. */
export interface StripFades {
  readonly left: boolean
  readonly right: boolean
}

/**
 * Which ends of the strip fade: the right while tabs go on past it, the left once it is scrolled.
 * @param scroll - the strip's `scrollLeft`, `clientWidth` and `scrollWidth`.
 * @returns the fading ends.
 */
export function stripFades(scroll: { readonly left: number; readonly width: number; readonly contentWidth: number }): StripFades {
  return {
    left: scroll.left > SEEN_TOLERANCE,
    right: scroll.left + scroll.width < scroll.contentWidth - SEEN_TOLERANCE,
  }
}

/** A span along the strip, in one set of coordinates. */
export interface Span {
  readonly left: number
  readonly right: number
}

/**
 * How many tabs 「⌄ n」 counts (卡片实现规格 4.3): those whose content is cut by the strip's ends or lies under a fade.
 * Each tab's content is what must show: its icon, name and marks, and its × only where the × is drawn.
 * @param strip - the strip's visible span.
 * @param fades - its fading ends.
 * @param scale - screen pixels per CSS pixel, as the spans are measured on the screen.
 * @param contents - each tab's content span.
 * @returns the count.
 */
export function unseenTabCount(strip: Span, fades: StripFades, scale: number, contents: readonly Span[]): number {
  const seenFrom = strip.left + (fades.left ? FADE_WIDTH.left * scale : 0) - SEEN_TOLERANCE
  const seenTo = strip.right - (fades.right ? FADE_WIDTH.right * scale : 0) + SEEN_TOLERANCE
  return contents.filter(content => content.left < seenFrom || content.right > seenTo).length
}

/** One tab of a strip on the screen, for placing a dragged tab. */
export interface TabSpan {
  readonly id: string
  readonly left: number
  readonly width: number
}

/**
 * Where a tab dragged along its strip goes: before the first other tab whose middle is right of the pointer, or at the
 * end (卡片设计稿 动画二).
 * @param others - the strip's other tabs in strip order, without the one dragged.
 * @param pointerX - the pointer, in the same coordinates as the tabs.
 * @returns the tab it goes before; null for the end.
 */
export function insertionBefore(others: readonly TabSpan[], pointerX: number): string | null {
  return others.find(tab => tab.left + tab.width / 2 > pointerX)?.id ?? null
}
