/**
 * A bar too short for its buttons folds them into its 「⋯」 (S11 1.9, 图 23、24): one by one in a fixed order until the
 * rest and the 「⋯」 fit, and back in the same order as the bar grows. The user's layout never changes.
 * @module
 */
import { BAR_BUTTON_IDS } from '../contract.ts'
import type { BarRow } from './bar-layout.ts'
import { isBuiltInButton } from './bar-buttons.ts'

/**
 * The order the built-in buttons fold in; the notification count and the zoom ratio stay on the bar the longest.
 * Plugins' buttons fold before all of them (负责人 12-17).
 */
const BUILT_IN_FOLD_ORDER: readonly string[] = [
  BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.newSession, BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.search,
  BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom,
]

/** A plain bar button's length along its bar, for a button not measured yet; the 「⋯」 is one too. */
export const PLAIN_BUTTON_PX = 28

/** What decides which buttons of one bar fold. */
export interface BarFit {
  /** The bar's buttons as placed. */
  readonly row: BarRow
  /** Each button's measured length along the bar. */
  readonly lengths: ReadonlyMap<string, number>
  /** The length the buttons may take. */
  readonly room: number
  /** The space between two buttons. */
  readonly gap: number
  /** What the start end costs on top of its buttons while it has any: the divider after the canvas button. */
  readonly startLead: number
}

/**
 * @param row - a bar's buttons as placed.
 * @returns them in the order they fold: plugins' from the end of the bar back, then the built-ins' fixed order.
 */
export function foldOrder(row: BarRow): string[] {
  const placed = [...row.start, ...row.end]
  const plugins = placed.filter(id => !isBuiltInButton(id)).toReversed()
  const builtIns = BUILT_IN_FOLD_ORDER.filter(id => placed.includes(id))
  return [...plugins, ...builtIns]
}

/**
 * @param fit - the bar's buttons, their lengths and its room.
 * @returns the buttons that fold into the 「⋯」, in folding order; none when they all fit.
 */
export function foldedButtons(fit: BarFit): readonly string[] {
  const lengthOf = (ids: readonly string[]) => ids.reduce((total, id) => total + (fit.lengths.get(id) ?? PLAIN_BUTTON_PX), 0)
    + fit.gap * Math.max(0, ids.length - 1)
  const lengthWithout = (folded: readonly string[]) => {
    const start = fit.row.start.filter(id => !folded.includes(id))
    const end = fit.row.end.filter(id => !folded.includes(id))
    const lead = start.length > 0 ? fit.startLead : 0
    return lengthOf([...start, ...end]) + lead
  }
  if (lengthWithout([]) <= fit.room) return []
  const folded: string[] = []
  for (const id of foldOrder(fit.row)) {
    folded.push(id)
    const isFitting = lengthWithout(folded) + fit.gap + PLAIN_BUTTON_PX <= fit.room
    if (isFitting) break
  }
  return folded
}
