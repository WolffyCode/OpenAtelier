/**
 * A bar too short for its buttons folds them into its 「⋯」 (S11 1.9, 图 23、24): one by one in a fixed order until the
 * rest and the 「⋯」 fit, and back in the same order as the bar grows; the top bar's centre field shrinks before it
 * folds. The user's layout never changes.
 * @module
 */
import { BAR_BUTTON_IDS, type BarRow } from '../contract.ts'
import { PLAIN_BUTTON_PX, idsOn } from './bar-layout.ts'
import { isBuiltInButton } from './bar-buttons.ts'

/**
 * The order the built-in buttons fold in; the notification count and the zoom ratio stay on the bar the longest.
 * Plugins' buttons fold before all of them (负责人 12-17).
 */
const BUILT_IN_FOLD_ORDER: readonly string[] = [
  BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.newSession, BAR_BUTTON_IDS.sessions, BAR_BUTTON_IDS.search,
  BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom,
]


/** The top bar's centre: where the window's middle falls along the bar, and how wide its field may be drawn. */
export interface CentreFit {
  /** The window's middle, measured like the room: from where the buttons may start. */
  readonly middle: number
  /** As wide as the field is drawn when the bar has room for it (S11 1.2: 300). */
  readonly widest: number
  /** Narrower than this it folds instead (S11 1.2: 160). */
  readonly narrowest: number
}

/** What decides which buttons of one bar fold. */
export interface BarFit {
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
  /** The top bar's centre; none on the other bars. */
  readonly centre?: CentreFit
}

/** Which buttons fold, and how wide the centre's field is drawn while it stays. */
export interface Folding {
  /** In folding order; none when they all fit. */
  readonly folded: readonly string[]
  /** The centre's field width; undefined when the centre holds nothing or folded. */
  readonly centreWidth: number | undefined
}

/**
 * @param row - a bar's buttons as placed.
 * @returns them in the order they fold: plugins' from the end of the bar back, then the built-ins' fixed order.
 */
export function foldOrder(row: BarRow): string[] {
  const placed = idsOn(row)
  const plugins = placed.filter(id => !isBuiltInButton(id)).toReversed()
  const builtIns = BUILT_IN_FOLD_ORDER.filter(id => placed.includes(id))
  return [...plugins, ...builtIns]
}

/**
 * Fold buttons one by one until the rest fits with the kept stretch, the 「⋯」 among them. The centre's field is drawn
 * at the window's middle: as wide as it may be up to its widest, short of the buttons on either side and of the kept
 * stretch; it shrinks first and folds, in its turn, once even its narrowest does not fit (S11 1.2, 1.9).
 * @param fit - the bar's buttons, their lengths and its room.
 * @returns what folds and how wide the centre is drawn.
 */
export function foldedButtons(fit: BarFit): Folding {
  const lengthOf = (ids: readonly string[]) => ids.reduce((total, id) => total + (fit.lengths.get(id) ?? PLAIN_BUTTON_PX), 0)
    + fit.gap * Math.max(0, ids.length - 1)
  const centreWidthWithout = (folded: readonly string[]): number | undefined => {
    const centre = fit.row.centre.filter(id => !folded.includes(id))
    if (fit.centre === undefined || centre.length === 0) return undefined
    const start = fit.row.start.filter(id => !folded.includes(id))
    const startLength = start.length > 0 ? fit.startLead + lengthOf(start) : 0
    const end = fit.row.end.filter(id => !folded.includes(id))
    // The 「⋯」 stands at the end, a gap after the end's last button when there is one.
    const overflowGap = end.length > 0 ? fit.gap : 0
    const overflowLength = folded.length > 0 ? PLAIN_BUTTON_PX + overflowGap : 0
    const endLength = lengthOf(end) + overflowLength
    const besideStart = fit.centre.middle - startLength
    const besideEnd = fit.room - fit.centre.middle - endLength
    return Math.min(fit.centre.widest, 2 * Math.min(besideStart, besideEnd), fit.room - startLength - endLength - fit.kept)
  }
  const fitsWithout = (folded: readonly string[]) => {
    const centreWidth = centreWidthWithout(folded)
    if (centreWidth !== undefined) return centreWidth >= (fit.centre?.narrowest ?? 0)
    const start = fit.row.start.filter(id => !folded.includes(id))
    const end = fit.row.end.filter(id => !folded.includes(id))
    const lead = start.length > 0 ? fit.startLead : 0
    const overflow = folded.length > 0 ? fit.gap + PLAIN_BUTTON_PX : 0
    return lengthOf([...start, ...end]) + lead + overflow + fit.kept <= fit.room
  }
  const folded: string[] = []
  for (const id of [undefined, ...foldOrder(fit.row)]) {
    if (id !== undefined) folded.push(id)
    if (fitsWithout(folded)) break
  }
  return { folded, centreWidth: centreWidthWithout(folded) }
}
