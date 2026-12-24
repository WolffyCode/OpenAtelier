/**
 * A bar too short for its buttons folds them into its 「⋯」 (S11 1.9, 图 23、24): one by one in a fixed order until the
 * rest and the 「⋯」 fit, and back in the same order as the bar grows. The user's layout never changes.
 * @module
 */
import { BAR_BUTTON_IDS, type BarRow } from '../contract.ts'
import { PLAIN_BUTTON_PX } from './bar-grid.ts'
import { idsOn } from './bar-layout.ts'
import { barButtonGroup, isBuiltInButton, type BarButtons } from './bar-buttons.ts'

/** From this many folded buttons on, the 「⋯」 is their number instead. */
export const OVERFLOW_COUNT_FROM = 10

/** The order the built-in buttons fold in; the notification count and the zoom ratio stay on the bar the longest. */
const BUILT_IN_FOLD_ORDER: readonly string[] = [
  BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.minimap,
  BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom,
]

/** What decides which buttons of one bar fold. */
export interface BarFit {
  readonly buttons: BarButtons
  /** The bar's buttons as placed. */
  readonly row: BarRow
  /** Each button's measured length along the bar. */
  readonly lengths: ReadonlyMap<string, number>
  /** The length the buttons may take. */
  readonly room: number
  /** What has to stay empty along the bar besides the buttons: the top row's stretch for dragging the window. */
  readonly kept: number
  /** The space between two buttons. */
  readonly gap: number
  /** What the start end costs on top of its buttons while it has any: the divider after the canvas button and the gaps around it. */
  readonly startLead: number
}

/**
 * @param row - a bar's buttons as placed.
 * @param buttons - the buttons and what they say of themselves.
 * @returns what users installed in reverse bar order, the software's other buttons, its card kinds in reverse grid
 *   order, then the built-in buttons.
 */
export function foldOrder(row: BarRow, buttons: BarButtons): string[] {
  const placed = idsOn(row)
  const gridPlaceOf = (id: string) => buttons.descriptions.get(id)?.cardKind?.order
  const isUsers = (id: string) => barButtonGroup(id, buttons) === 'user'
  const users = placed.filter(isUsers).toReversed()
  const others = placed.filter(id => !isUsers(id) && !isBuiltInButton(id))
  const plain = others.filter(id => gridPlaceOf(id) === undefined).toReversed()
  const cards = others.filter(id => gridPlaceOf(id) !== undefined)
    .toSorted((left, right) => (gridPlaceOf(right) ?? 0) - (gridPlaceOf(left) ?? 0))
  const builtIns = BUILT_IN_FOLD_ORDER.filter(id => placed.includes(id))
  return [...users, ...plain, ...cards, ...builtIns]
}

/**
 * Fold buttons one by one until the rest fits with the kept stretch, the 「⋯」 among them (S11 1.9).
 * @param fit - the bar's buttons, their lengths and its room.
 * @returns what folds, in folding order; none when they all fit.
 */
export function foldedButtons(fit: BarFit): readonly string[] {
  const lengthOf = (ids: readonly string[]) => ids.reduce((total, id) => total + (fit.lengths.get(id) ?? PLAIN_BUTTON_PX), 0)
    + fit.gap * Math.max(0, ids.length - 1)
  const fitsWithout = (folded: readonly string[]) => {
    const start = fit.row.start.filter(id => !folded.includes(id))
    const end = fit.row.end.filter(id => !folded.includes(id))
    const lead = start.length > 0 ? fit.startLead : 0
    const overflow = folded.length > 0 ? fit.gap + PLAIN_BUTTON_PX : 0
    return lengthOf([...start, ...end]) + lead + overflow + fit.kept <= fit.room
  }
  const folded: string[] = []
  for (const id of [undefined, ...foldOrder(fit.row, fit.buttons)]) {
    if (id !== undefined) folded.push(id)
    if (fitsWithout(folded)) break
  }
  return folded
}
