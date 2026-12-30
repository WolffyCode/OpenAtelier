/**
 * Where the bar buttons are (S11 1.1): per edge, the buttons at its two ends, in order, and the rules that move them.
 * Each canvas keeps its own layout (bar-arrangement.ts); a bar is drawn only when a registered button is placed on it.
 * @module
 */
import { points } from '@openatelier/contracts-plugin'

export const BAR_BUTTON_IDS = {
  canvas: 'oa:canvas.list',
  settings: 'oa:app.settings', notifications: 'oa:app.notifications', zoom: 'oa:canvas.zoom',
  sessions: points.history, search: 'oa:app.search', newSession: points.newChat, minimap: 'oa:canvas.minimap',
} as const

export type BarLabel = [name: string, glyph: string, color?: string]
/** In the order the canvas settings list them. */
export const BUILTIN_BUTTONS = new Map<string, BarLabel>([
  [BAR_BUTTON_IDS.sessions, ['会话', 'oi/toolwindows/agents']],
  [BAR_BUTTON_IDS.search, ['搜索', 'general/search']],
  [BAR_BUTTON_IDS.minimap, ['小地图', 'minimap']],
  [BAR_BUTTON_IDS.settings, ['设置', 'general/settings']],
  [BAR_BUTTON_IDS.notifications, ['通知', 'toolwindows/notifications']],
  [BAR_BUTTON_IDS.zoom, ['缩放', 'stack-cards']],
  [BAR_BUTTON_IDS.canvas, ['画布', 'canvas-default']],
  [BAR_BUTTON_IDS.newSession, ['新会话', 'session-new']],
])
/** Whether a plugin of the user brings the button. Every other is the software's own. */
export const isUserButton = (id: string) => id.startsWith('oa:user.')
export const BAR_NAMES = { top: '顶栏', left: '左栏', right: '右栏', bottom: '底栏' }

export type BarEdge = 'top' | 'left' | 'right' | 'bottom'
export type BarSegment = 'start' | 'end'
export type BarRow = Readonly<Record<BarSegment, readonly string[]>>
export type BarLayout = Readonly<Record<BarEdge, BarRow>>

export const isSide = (edge: BarEdge) => edge === 'left' || edge === 'right'
/** @returns An end of a bar as the user reads it, such as 右栏靠上. */
export function placeName(edge: BarEdge, segment: BarSegment) {
  const [start, end] = isSide(edge) ? ['靠上', '靠下'] : ['靠左', '靠右']
  return BAR_NAMES[edge] + (segment === 'start' ? start : end)
}

/** The edges in the order the shell draws them. */
export const BAR_EDGES: readonly BarEdge[] = ['top', 'left', 'right', 'bottom']
/** A bar's parts in the order they run along it. */
export const BAR_SEGMENTS: readonly BarSegment[] = ['start', 'end']

/** A bar with nothing on it. */
export const EMPTY_ROW: BarRow = { start: [], end: [] }

/**
 * What the software comes with (S11 1.1): the canvas button at the left of the top bar, settings then notifications at the
 * top of the right bar, the zoom last on the bottom bar's right; sessions, new session and the search on no bar.
 */
export const DEFAULT_BAR_LAYOUT: BarLayout = {
  top: { ...EMPTY_ROW, start: [BAR_BUTTON_IDS.canvas] },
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

/** Place before this neighbour in the stored segment, or at the end when there is none. */
export interface BarSpot {
  readonly edge: BarEdge
  readonly segment: BarSegment
  readonly before?: string
}

/**
 * @param layout - where the buttons go.
 * @param id - a button's registration id.
 * @returns where the button is, or undefined when it is on no bar.
 */
export function spotOf(layout: BarLayout, id: string): BarSpot | undefined {
  for (const edge of BAR_EDGES) {
    for (const segment of BAR_SEGMENTS) {
      const row = layout[edge][segment]
      const index = row.indexOf(id)
      if (index < 0) continue
      const before = row[index + 1]
      return before ? { edge, segment, before } : { edge, segment }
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
 * Move a button without disturbing the order of folded or unavailable neighbours.
 * @param layout - where the buttons go.
 * @param id - the button.
 * @param spot - where it goes.
 * @returns the new layout.
 */
export function withButtonAt(layout: BarLayout, id: string, spot: BarSpot): BarLayout {
  const without = withoutButton(layout, id)
  const placed = [...without[spot.edge][spot.segment]]
  const anchor = spot.before ? placed.indexOf(spot.before) : -1
  placed.splice(anchor < 0 ? placed.length : anchor, 0, id)
  return { ...without, [spot.edge]: { ...without[spot.edge], [spot.segment]: placed } }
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
  const layout = { top, left, right, bottom }
  const ids = BAR_EDGES.flatMap(edge => idsOn(layout[edge]))
  if (new Set(ids).size !== ids.length ||
    ids.some(id => !Object.values(BAR_BUTTON_IDS).some(key => key === id) &&
    !/^oa:user\.[a-z][a-z0-9-]{0,62}\.[a-zA-Z0-9._-]+$/u.test(id))) return
  return layout
}
