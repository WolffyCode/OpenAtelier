/**
 * A bar too short for its buttons folds them into its 「⋯」 (S11 1.9, 图 23、24): one by one in a fixed order until the
 * rest and the 「⋯」 fit, and back in the same order as the bar grows. The user's layout never changes.
 * @module
 */
import { BAR_BUTTON_IDS, type BarRow } from '../contract.ts'
import { PLAIN_BUTTON_PX, idsOn } from './bar-layout.ts'
import { isBuiltInButton, type BarButtonDescriptions } from './bar-buttons.ts'

/**
 * The order the built-in buttons fold in; the notification count and the zoom ratio stay on the bar the longest.
 * Plugins' buttons fold before all of them (负责人 12-17).
 */
const BUILT_IN_FOLD_ORDER: readonly string[] = [
  BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.minimap,
  BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom,
]


/** What decides which buttons of one bar fold. */
export interface BarFit {
  readonly descriptions: BarButtonDescriptions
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
  /** What the start end costs on top of its buttons while it has any: the divider after the canvas button. */
  readonly startLead: number
}

/**
 * @param row - a bar's buttons as placed.
 * @param descriptions - the live groups and grid positions.
 * @returns plugins in reverse bar order, kinds in reverse grid order, then system buttons.
 */
export function foldOrder(row: BarRow, descriptions: BarButtonDescriptions): string[] {
  const placed = idsOn(row)
  const cards = [...descriptions.values()]
    .filter(info => info.group === 'cards' && placed.includes(info.id))
    .toSorted((left, right) => (left.order ?? Infinity) - (right.order ?? Infinity))
    .map(info => info.id)
    .reverse()
  const plugins = placed.filter(id => !isBuiltInButton(id) && !cards.includes(id)).toReversed()
  const builtIns = BUILT_IN_FOLD_ORDER.filter(id => placed.includes(id))
  return [...plugins, ...cards, ...builtIns]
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
  for (const id of [undefined, ...foldOrder(fit.row, fit.descriptions)]) {
    if (id !== undefined) folded.push(id)
    if (fitsWithout(folded)) break
  }
  return folded
}
