/**
 * Where the bar buttons are (S11 1.1): per edge, the buttons at its two ends, in order. The shell owns the layout;
 * a bar is drawn only when a registered button is placed on it.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, type BarEdge } from '../contract.ts'

/** A bar's two ends: left and right on a top or bottom bar, top and bottom on a side bar. */
export type BarSegment = 'start' | 'end'

/** The buttons on one bar, by end, in order from the start of each end. */
export type BarRow = Readonly<Record<BarSegment, readonly string[]>>

/** The whole layout: every edge, with nothing on an edge whose bar is not drawn. */
export type BarLayout = Readonly<Record<BarEdge, BarRow>>

/** The edges in the order the shell draws them. */
export const BAR_EDGES: readonly BarEdge[] = ['top', 'left', 'right', 'bottom']

const EMPTY_ROW: BarRow = { start: [], end: [] }

/** The default layout: everything on the top bar, the canvas-wide buttons left and the window ones right (S11 1.1). */
export const DEFAULT_BAR_LAYOUT: BarLayout = {
  top: {
    start: [BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.newSession, BAR_BUTTON_IDS.search],
    end: [BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom],
  },
  left: EMPTY_ROW,
  right: EMPTY_ROW,
  bottom: EMPTY_ROW,
}

/**
 * The layout as drawn: only the buttons some plugin has registered.
 * @param layout - where the buttons go.
 * @param registered - the ids of the registered bar buttons.
 * @returns the same layout without the ids nobody registered.
 */
export function placedLayout(layout: BarLayout, registered: ReadonlySet<string>): BarLayout {
  const keep = (ids: readonly string[]) => ids.filter(id => registered.has(id))
  const rowOf = (row: BarRow): BarRow => ({ start: keep(row.start), end: keep(row.end) })
  return { top: rowOf(layout.top), left: rowOf(layout.left), right: rowOf(layout.right), bottom: rowOf(layout.bottom) }
}

/**
 * @param row - one bar's buttons.
 * @returns whether the bar has a button and so is drawn.
 */
export function hasButtons(row: BarRow): boolean {
  return row.start.length > 0 || row.end.length > 0
}

/**
 * Follow which bar buttons are registered.
 * @param ctx - the shell's scope with the slot registry.
 * @returns the registered ids, a new set only when the registrations changed.
 */
export function registeredBarButtons(ctx: Context): HostObservable<ReadonlySet<string>> {
  let version: number | undefined
  let ids: ReadonlySet<string> = new Set()
  return {
    getSnapshot() {
      const current = ctx.slots.getVersion(BAR_BUTTON_SLOT)
      if (current === version) return ids
      version = current
      ids = new Set(ctx.slots.entries(BAR_BUTTON_SLOT).flatMap(({ options }) => options.id === undefined ? [] : [options.id]))
      return ids
    },
    subscribe: listener => ctx.slots.subscribe(BAR_BUTTON_SLOT, listener),
  }
}
