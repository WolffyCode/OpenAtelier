/**
 * Keep the selected tab of a strip in sight. Only the strip itself scrolls: `scrollIntoView` would also scroll the
 * canvas stage, an `overflow: hidden` ancestor, and move the cards out from under the camera.
 * @module
 */

/** A strip's scroll position and width, and one tab's place in it. */
export interface StripView {
  readonly scrollLeft: number
  readonly width: number
  readonly tabLeft: number
  readonly tabWidth: number
}

/**
 * The scroll position that shows the whole tab, moving as little as possible.
 * @param view - the strip and the tab.
 * @returns the new `scrollLeft`.
 */
export function revealedScrollLeft(view: StripView): number {
  if (view.tabLeft < view.scrollLeft) return view.tabLeft
  const tabRight = view.tabLeft + view.tabWidth
  if (tabRight > view.scrollLeft + view.width) return tabRight - view.width
  return view.scrollLeft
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
