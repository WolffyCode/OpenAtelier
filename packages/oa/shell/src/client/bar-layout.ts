/**
 * Where the bar buttons are (S11 1.1): per edge, the buttons at its two ends, in order, and the rules that move them.
 * Each canvas keeps its own layout (bar-arrangement.ts); a bar is drawn only when a registered button is placed on it.
 * @module
 */
import { BAR_BUTTON_IDS, type BarEdge, type BarLayout, type BarRow, type BarSegment } from '../contract.ts'

/** The top row's height: it is always there (S11 1.2). */
export const TOP_ROW_PX = 40
/** A side bar's width, drawn only with a button on it. */
export const SIDE_BAR_PX = 44
/** The bottom bar's height, drawn only with a button on it. */
export const BOTTOM_BAR_PX = 36
/** A plain bar button's length along its bar, for a button not measured yet; the 「⋯」 is one too. */
export const PLAIN_BUTTON_PX = 28

/** The edges in the order the shell draws them. */
export const BAR_EDGES: readonly BarEdge[] = ['top', 'left', 'right', 'bottom']
/** A bar's parts in the order they run along it. */
export const BAR_SEGMENTS: readonly BarSegment[] = ['start', 'end']

/** A bar with nothing on it. */
export const EMPTY_ROW: BarRow = { start: [], end: [] }

/**
 * The system default (S11 1.1, 主人 12-18、12-19): settings then notifications at the top of the right bar, the zoom
 * last on the bottom bar's right; sessions, new session and the search on no bar.
 */
export const DEFAULT_BAR_LAYOUT: BarLayout = {
  top: EMPTY_ROW,
  left: EMPTY_ROW,
  right: { ...EMPTY_ROW, start: [BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.notifications] },
  bottom: { ...EMPTY_ROW, end: [BAR_BUTTON_IDS.zoom] },
}

/**
 * @param row - one bar's buttons.
 * @returns them all, start and end in order.
 */
export function idsOn(row: BarRow): string[] {
  return BAR_SEGMENTS.flatMap(segment => row[segment])
}

/**
 * @param layout - where the buttons go.
 * @param keep - whether a button stays.
 * @returns the same layout with only the buttons kept.
 */
function filteredLayout(layout: BarLayout, keep: (id: string) => boolean): BarLayout {
  const rowOf = (row: BarRow): BarRow => ({ start: row.start.filter(keep), end: row.end.filter(keep) })
  return { top: rowOf(layout.top), left: rowOf(layout.left), right: rowOf(layout.right), bottom: rowOf(layout.bottom) }
}

/**
 * The layout as drawn: only the buttons some plugin has registered.
 * @param layout - where the buttons go.
 * @param registered - the registered bar buttons.
 * @returns the same layout without the ids nobody registered.
 */
export function placedLayout(layout: BarLayout, registered: RegisteredBarButtons): BarLayout {
  return filteredLayout(layout, id => registered.has(id))
}

/**
 * @param row - one bar's buttons.
 * @returns whether the bar has a button and so is drawn.
 */
export function hasButtons(row: BarRow): boolean {
  return idsOn(row).length > 0
}

/** The registered bar buttons: each registration id with the label it registered, for the 「栏里放什么…」 rows. */
export type RegisteredBarButtons = ReadonlyMap<string, string | undefined>

/** Where one button is: an edge, an end of its bar and its position there. */
export interface BarSpot {
  readonly edge: BarEdge
  readonly segment: BarSegment
  readonly index: number
}

/**
 * @param layout - where the buttons go.
 * @param id - a button's registration id.
 * @returns where the button is, or undefined when it is on no bar.
 */
export function spotOf(layout: BarLayout, id: string): BarSpot | undefined {
  for (const edge of BAR_EDGES) {
    for (const segment of BAR_SEGMENTS) {
      const index = layout[edge][segment].indexOf(id)
      if (index !== -1) return { edge, segment, index }
    }
  }
  return undefined
}

/**
 * Take a button off the bars.
 * @param layout - where the buttons go.
 * @param id - the button.
 * @returns the layout without it.
 */
export function withoutButton(layout: BarLayout, id: string): BarLayout {
  return filteredLayout(layout, other => other !== id)
}

/**
 * Put a button at a spot, taking it from where it was; an index past the end puts it last.
 * @param layout - where the buttons go.
 * @param id - the button.
 * @param spot - where it goes, counted among the buttons there once it has left its old place.
 * @returns the new layout.
 */
export function withButtonAt(layout: BarLayout, id: string, spot: BarSpot): BarLayout {
  const without = withoutButton(layout, id)
  const ids = without[spot.edge][spot.segment]
  const index = Math.max(0, Math.min(spot.index, ids.length))
  const placed = [...ids.slice(0, index), id, ...ids.slice(index)]
  return { ...without, [spot.edge]: { ...without[spot.edge], [spot.segment]: placed } }
}

/**
 * Move a button to the end of an edge's bar, as the menu's 移到 does: a top or bottom bar takes it at the end of the end
 * the button is on now (a button coming from a side bar goes to the start), a side bar at the end of its start.
 * @param layout - where the buttons go.
 * @param id - the button.
 * @param edge - the bar it goes to.
 * @returns the new layout; the same one when it is already on that bar.
 */
export function movedToEdge(layout: BarLayout, id: string, edge: BarEdge): BarLayout {
  const spot = spotOf(layout, id)
  if (spot?.edge === edge) return layout
  const isToCrossBar = edge === 'top' || edge === 'bottom'
  const isFromCrossBarEnd = spot !== undefined && spot.segment === 'end' && (spot.edge === 'top' || spot.edge === 'bottom')
  const segment: BarSegment = isToCrossBar && isFromCrossBarEnd ? 'end' : 'start'
  return withButtonAt(layout, id, { edge, segment, index: Number.POSITIVE_INFINITY })
}

/**
 * Read a layout from what was kept (the boot snapshot): anything that is not one counts as none.
 * @param value - what was kept.
 * @returns the layout it holds, or undefined.
 */
export function layoutOf(value: unknown): BarLayout | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const rowOf = (raw: unknown): BarRow | undefined => {
    if (typeof raw !== 'object' || raw === null) return undefined
    const { start, end } = raw as Record<string, unknown>
    const isIds = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.every(id => typeof id === 'string')
    return isIds(start) && isIds(end) ? { start, end } : undefined
  }
  const rows = BAR_EDGES.map(edge => rowOf(record[edge]))
  if (rows.some(row => row === undefined)) return undefined
  const [top, left, right, bottom] = rows as [BarRow, BarRow, BarRow, BarRow]
  return { top, left, right, bottom }
}
