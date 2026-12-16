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
