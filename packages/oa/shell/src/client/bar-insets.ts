/**
 * What the bars take of each window edge (S11 1.3): one model the frame writes its CSS variables from and `ctx.barInsets`
 * hands to the canvas, so where cards are cut under the bars and what the camera frames inside never disagree.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarArrangement, BarEdge, BarEdgePixels, BarInsets, BarLayout, BarVisibility } from '../contract.ts'
import { BOTTOM_BAR_PX, PLAIN_BUTTON_PX, SIDE_BAR_PX, TOP_ROW_PX } from './bar-grid.ts'
import { DEFAULT_BAR_LAYOUT, hasButtons, placedLayout, type RegisteredBarButtons } from './bar-layout.ts'

/** How far past a bar's buttons cards under it are cut off (S11 1.3, owner 2026-12-19). */
const CLIP_GAP_PX = 4

/**
 * What bars of these sizes take, with the line cards are cut at: 4 past the inner edge of each bar's buttons, which
 * sit in the middle of the bar, so 38 in from the top and the bottom and 40 in from a side. An edge
 * without a bar takes and cuts nothing.
 * @param taken - the pixels each edge's bar takes.
 * @returns the insets.
 */
function withClip(taken: BarEdgePixels): BarInsets {
  const lineOf = (inset: number) => inset > 0 ? (inset + PLAIN_BUTTON_PX) / 2 + CLIP_GAP_PX : 0
  const clip = { top: lineOf(taken.top), right: lineOf(taken.right), bottom: lineOf(taken.bottom), left: lineOf(taken.left) }
  return { ...taken, clip }
}

/** What hidden bars take: the top row alone, which is always there. */
const HIDDEN_INSETS: BarInsets = withClip({ top: TOP_ROW_PX, right: 0, bottom: 0, left: 0 })

/**
 * The insets of a layout as the window draws it: the top row always, a side or the bottom bar while it has buttons.
 * @param layout - the buttons as drawn.
 * @returns the pixels each edge's bar takes, and where cards are cut under them.
 */
export function insetsOf(layout: BarLayout): BarInsets {
  const width = (edge: BarEdge, size: number) => hasButtons(layout[edge]) ? size : 0
  const right = width('right', SIDE_BAR_PX)
  const left = width('left', SIDE_BAR_PX)
  return withClip({ top: TOP_ROW_PX, right, bottom: width('bottom', BOTTOM_BAR_PX), left })
}

/**
 * The insets of some bars, shown by this window or not.
 * @param arrangement - the bars.
 * @param registered - the buttons there are.
 * @returns the pixels each edge's bar takes; the top row's alone while they are hidden.
 */
export function insetsOfArrangement({ layout, isHidden }: BarArrangement, registered: RegisteredBarButtons): BarInsets {
  if (isHidden) return HIDDEN_INSETS
  return insetsOf(placedLayout(layout ?? DEFAULT_BAR_LAYOUT, registered))
}

// The lines follow from what the bars take, so the four sizes say whether anything changed.
function isSame(one: BarInsets, other: BarInsets): boolean {
  return one.top === other.top && one.right === other.right && one.bottom === other.bottom && one.left === other.left
}

/** Where the insets are read from: the wanted layout, the registered buttons and whether the bars are hidden. */
export interface BarInsetsSources {
  readonly layout: HostObservable<BarLayout>
  readonly registered: HostObservable<RegisteredBarButtons>
  readonly visibility: HostObservable<BarVisibility>
}

/**
 * Follow the insets: the drawn bars', or the top row alone while the bars are hidden.
 * @param sources - the layout, the buttons and the visibility.
 * @returns the insets, a new value only when one edge changed.
 */
export function followBarInsets(sources: BarInsetsSources): HostObservable<BarInsets> {
  const compute = () => insetsOfArrangement({
    layout: sources.layout.getSnapshot(), isHidden: sources.visibility.getSnapshot().isHidden,
  }, sources.registered.getSnapshot())
  let insets = compute()
  return {
    getSnapshot() {
      const next = compute()
      if (!isSame(next, insets)) insets = next
      return insets
    },
    subscribe(listener) {
      const releases = [sources.layout, sources.registered, sources.visibility].map(source => source.subscribe(listener))
      return () => { releases.forEach((release) => { release() }) }
    },
  }
}
