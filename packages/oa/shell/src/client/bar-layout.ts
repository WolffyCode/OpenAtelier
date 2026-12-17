/**
 * Where the bar buttons are (S11 1.1): per edge, the buttons at its two ends, in order. The shell owns the layout;
 * a bar is drawn only when a registered button is placed on it.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import { resolveSlotLabel, type HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { BAR_BUTTON_IDS, BAR_BUTTON_SLOT, type BarEdge } from '../contract.ts'

/** A bar's two ends: left and right on a top or bottom bar, top and bottom on a side bar. */
export type BarSegment = 'start' | 'end'

/** The buttons on one bar, by end, in order from the start of each end. */
export type BarRow = Readonly<Record<BarSegment, readonly string[]>>

/** The whole layout: every edge, with nothing on an edge whose bar is not drawn. */
export type BarLayout = Readonly<Record<BarEdge, BarRow>>

/** The top row's height: it is always there (S11 1.2). */
export const TOP_ROW_PX = 40
/** A side bar's width, drawn only with a button on it. */
export const SIDE_BAR_PX = 44
/** The bottom bar's height, drawn only with a button on it. */
export const BOTTOM_BAR_PX = 36

/** The edges in the order the shell draws them. */
export const BAR_EDGES: readonly BarEdge[] = ['top', 'left', 'right', 'bottom']

/** A bar with nothing on it. */
export const EMPTY_ROW: BarRow = { start: [], end: [] }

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
 * @param registered - the registered bar buttons.
 * @returns the same layout without the ids nobody registered.
 */
export function placedLayout(layout: BarLayout, registered: RegisteredBarButtons): BarLayout {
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

/** The registered bar buttons: each registration id with the label it registered, for the 「栏里放什么…」 rows. */
export type RegisteredBarButtons = ReadonlyMap<string, string | undefined>

/**
 * Follow which bar buttons are registered.
 * @param ctx - the shell's scope with the slot registry and the locale.
 * @returns the registered ids and labels, a new map only when the registrations or the language changed.
 */
export function registeredBarButtons(ctx: Context): HostObservable<RegisteredBarButtons> {
  let version: number | undefined
  let language: number | undefined
  let buttons: RegisteredBarButtons = new Map()
  return {
    getSnapshot() {
      const current = ctx.slots.getVersion(BAR_BUTTON_SLOT)
      const revision = ctx.locale.getSnapshot().revision
      if (current === version && revision === language) return buttons
      version = current
      language = revision
      buttons = new Map(ctx.slots.entries(BAR_BUTTON_SLOT).flatMap(({ options }) =>
        options.id === undefined ? [] : [[options.id, resolveSlotLabel(options.label)] as const]))
      return buttons
    },
    subscribe(listener) {
      const releaseSlot = ctx.slots.subscribe(BAR_BUTTON_SLOT, listener)
      const releaseLocale = ctx.locale.subscribe(listener)
      return () => {
        releaseLocale()
        releaseSlot()
      }
    },
  }
}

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
    for (const segment of ['start', 'end'] as const) {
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
  const keep = (ids: readonly string[]) => ids.filter(other => other !== id)
  const rowOf = (row: BarRow): BarRow => ({ start: keep(row.start), end: keep(row.end) })
  return { top: rowOf(layout.top), left: rowOf(layout.left), right: rowOf(layout.right), bottom: rowOf(layout.bottom) }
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
 * Move a button to the end of an edge's bar, as the menu's 移到 does: a top or bottom bar takes it at the end of the
 * end the button is on now (a button coming from a side bar goes to the start), a side bar at the end of its start.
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

/** Where the layout is kept on this device. */
const STORAGE_KEY = 'openatelier.shell.bar-layout'

/** The device's key-value storage. */
export type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * @param value - what was stored.
 * @returns the layout it holds, or undefined when it holds none (nothing stored, or something that is not a layout).
 */
function storedLayout(value: unknown): BarLayout | undefined {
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

/**
 * The bar layout of this client (S11 1.4 第 6 条): every canvas and window of the device the same, kept on the device
 * only. The shell is its only writer; the menus, the drag and the 「栏里放什么…」 dialog all change it here.
 */
export class BarLayoutStore implements HostObservable<BarLayout> {
  private layout: BarLayout
  private readonly listeners = new Set<() => void>()

  /** @param storage - the device's storage. */
  constructor(private readonly storage: DeviceStorage) {
    this.layout = this.read() ?? DEFAULT_BAR_LAYOUT
  }

  getSnapshot = (): BarLayout => this.layout

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Put a button somewhere, or take it off the bars.
   * @param id - the button.
   * @param spot - where it goes; undefined takes it off.
   */
  place(id: string, spot: BarSpot | undefined): void {
    this.write(spot === undefined ? withoutButton(this.layout, id) : withButtonAt(this.layout, id, spot))
  }

  /**
   * Move a button to the end of another bar.
   * @param id - the button.
   * @param edge - the bar.
   */
  moveToEdge(id: string, edge: BarEdge): void {
    this.write(movedToEdge(this.layout, id, edge))
  }

  /** Back to the default layout, forgetting the stored one. */
  reset(): void {
    try {
      this.storage.removeItem(STORAGE_KEY)
    } catch (error) {
      // The device refused (storage off or full): the default still shows; it just is not remembered.
      console.warn('oa-shell: cannot forget the bar layout', error)
    }
    this.publish(DEFAULT_BAR_LAYOUT)
  }

  private read(): BarLayout | undefined {
    try {
      const raw = this.storage.getItem(STORAGE_KEY)
      return raw === null ? undefined : storedLayout(JSON.parse(raw))
    } catch (error) {
      // Storage off, or the stored text is not JSON: start from the default.
      console.warn('oa-shell: cannot read the bar layout', error)
      return undefined
    }
  }

  private write(layout: BarLayout): void {
    if (layout === this.layout) return
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(layout))
    } catch (error) {
      // The device refused: the new layout still shows for this window; it just is not remembered.
      console.warn('oa-shell: cannot keep the bar layout', error)
    }
    this.publish(layout)
  }

  private publish(layout: BarLayout): void {
    this.layout = layout
    for (const listener of this.listeners) listener()
  }
}
