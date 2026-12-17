/**
 * What the bars take of each window edge (S11 1.3): one model the frame writes its CSS variables from and `ctx.barInsets`
 * hands to the canvas, so what the cards fade under and what the camera frames inside never disagree.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BarEdge, BarInsets } from '../contract.ts'
import {
  BOTTOM_BAR_PX, SIDE_BAR_PX, TOP_ROW_PX, hasButtons, placedLayout, type BarLayout, type RegisteredBarButtons,
} from './bar-layout.ts'
import { shownLayout, type BarVisibility } from './bar-visibility.ts'

/**
 * The insets of a layout as the window draws it: the top row always, a side or the bottom bar while it has buttons.
 * @param layout - the buttons as drawn.
 * @returns the pixels each edge's bar takes.
 */
export function insetsOf(layout: BarLayout): BarInsets {
  const width = (edge: BarEdge, size: number) => hasButtons(layout[edge]) ? size : 0
  return { top: TOP_ROW_PX, right: width('right', SIDE_BAR_PX), bottom: width('bottom', BOTTOM_BAR_PX), left: width('left', SIDE_BAR_PX) }
}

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
 * Follow the insets. A peeking bar shows over the cards, so the room stays what it was with the bars hidden.
 * @param sources - the layout, the buttons and the visibility.
 * @returns the insets, a new value only when one edge changed.
 */
export function followBarInsets(sources: BarInsetsSources): HostObservable<BarInsets> {
  const compute = () => {
    const placed = placedLayout(sources.layout.getSnapshot(), sources.registered.getSnapshot())
    const isHidden = sources.visibility.getSnapshot().isHidden
    return insetsOf(shownLayout(placed, { isHidden, peeking: undefined }))
  }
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
