/** What the dark theme draws in the card fixture and the whole window, as Chromium serializes it (主人 12-21). */
import type { Locator } from 'playwright'

/** The accent's own colors: a button and the shown tab of the focused card, whatever the canvas's color is. */
export const FIXED_ACCENT = {
  button: ['rgb(57, 111, 224)', 'rgb(255, 255, 255)'],
  shownTab: ['rgb(48, 59, 83)', 'rgb(80, 114, 173) 0px 0px 0px 1px inset'],
} as const

/** The canvas colors the tests pick (openIdea's project colors). */
export const CANVAS_COLOR = { purple: '#955ae0', teal: '#24a394', orange: '#e08855', rose: '#c84d8f' } as const

/**
 * The color the line of light on a card's edge is drawn from.
 * @param card - the card.
 * @returns `#rrggbb` as the theme writes it.
 */
export function lineColorOf(card: Locator): Promise<string> {
  return card.locator('[data-oa-status-flow]').evaluate(line => getComputedStyle(line).getPropertyValue('--oa-flow-color').trim())
}
