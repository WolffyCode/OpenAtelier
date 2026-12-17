/**
 * A card's name (卡片实现规格 8.1): the one the user gave it; else its first tab that is not a grid, with more such tabs
 * 「名字 等 N 个」, N counting the tabs that are not grids; with only grids 「空白卡 N」, N the card's place among the canvas's cards.
 * @module
 */
import type { CardName } from '../contract.ts'
import type { ComponentId } from '../types.ts'
import { GRID_KIND } from './grid-kind.ts'

/** A tab as the name reads it. */
export interface NamedTab {
  readonly id: ComponentId
  readonly kind: string
  readonly title: string
}

/** How the name is written in the window's language. */
export interface CardNameCopy {
  readonly many: (name: string, count: number) => string
  readonly blank: (ordinal: number) => string
}

/**
 * @param tabs - the card's tabs in order.
 * @param ordinal - the card's place among the canvas's cards, from 1.
 * @param copy - how it is written.
 * @param given - the name the user gave the card (S7 重命名卡片), if any.
 * @returns the name and the tab it comes from; no tab for a name the user gave.
 */
export function cardName(tabs: readonly NamedTab[], ordinal: number, copy: CardNameCopy, given?: string): CardName {
  if (given !== undefined) return { name: given, namedBy: undefined }
  // Grids are not counted: [Draft, grid] is just 「Draft」 (卡片实现规格 8.1).
  const namedTabs = tabs.filter(tab => tab.kind !== GRID_KIND)
  const [named] = namedTabs
  if (named === undefined) return { name: copy.blank(ordinal), namedBy: undefined }
  const name = namedTabs.length > 1 ? copy.many(named.title, namedTabs.length) : named.title
  return { name, namedBy: named.id }
}
