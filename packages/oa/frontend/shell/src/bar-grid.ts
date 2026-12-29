/**
 * The one grid the icons around the window sit on (S11 1.2, owner 2026-12-24): the same button and the same gap on all
 * four bars, and a corner's cell in the column of the side bar and in the row of the top or bottom bar alike. The window
 * draws it at its own size and the bar editor's picture smaller; both lay their bars out by the variables written here
 * (Bars.module.css).
 * @module
 */

/** A plain bar button, square; the 「⋯」 is one too. Also the length of a button not measured yet. */
export const PLAIN_BUTTON_PX = 28
/** A button on a side bar: the icon is as large as elsewhere, the bar narrower. */
const SIDE_BUTTON_PX = 24
/** The space between two buttons, on any bar and around a corner. */
export const BAR_GAP_PX = 6
/** The middle of a side bar's buttons, from the window's edge. */
export const COLUMN_MIDDLE_PX = 16

/**
 * The middle of the top and bottom bar's buttons, from the window's edge: a gap above a button and one below, so the
 * side bars, which start where these bars end, go on in the same steps.
 * @param button - the button's size.
 * @param gap - the space between two.
 * @returns the distance.
 */
function rowMiddle(button: number, gap: number): number {
  return button / 2 + gap
}

/** The top row's height: it is always there (S11 1.2). */
export const TOP_ROW_PX = 2 * rowMiddle(PLAIN_BUTTON_PX, BAR_GAP_PX)
/** The bottom bar's height, drawn only with a button on it. */
export const BOTTOM_BAR_PX = TOP_ROW_PX
/** A side bar's width, drawn only with a button on it. */
export const SIDE_BAR_PX = 2 * COLUMN_MIDDLE_PX
/** What a top or bottom bar leaves before its first and after its last button, so they are in the side bars' columns. */
export const CROSS_BAR_END_PX = COLUMN_MIDDLE_PX - PLAIN_BUTTON_PX / 2

/** Where cards are cut off under a side bar, from the window's edge: just past its buttons. */
export const SIDE_CUT_PX = COLUMN_MIDDLE_PX + SIDE_BUTTON_PX / 2 + 2
/** Where cards are cut off under the top row and the bottom bar. */
export const CROSS_CUT_PX = rowMiddle(PLAIN_BUTTON_PX, BAR_GAP_PX) + PLAIN_BUTTON_PX / 2 + 4

/**
 * The grid as CSS variables, in whole pixels at any scale so icons stay sharp.
 * @param scale - 1 for the window, less for a picture of it.
 * @returns the variables, for the element around the bars.
 */
export function barGridVariables(scale = 1): Readonly<Record<`--oa-bar-${string}`, string>> {
  const button = Math.round(PLAIN_BUTTON_PX * scale)
  const gap = Math.round(BAR_GAP_PX * scale)
  const px = (value: number) => `${String(value)}px`
  return {
    '--oa-bar-button': px(button),
    '--oa-bar-side-button': px(Math.round(SIDE_BUTTON_PX * scale)),
    '--oa-bar-gap': px(gap),
    '--oa-bar-row': px(rowMiddle(button, gap)),
    '--oa-bar-column': px(Math.round(COLUMN_MIDDLE_PX * scale)),
  }
}
