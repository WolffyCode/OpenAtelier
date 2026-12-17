/**
 * A card's name (卡片实现规格 8.1): its first tab that is not a grid; with more tabs,「名字 等 N 个」; with only grids,
 * 「空白卡 N」, N the card's place among the canvas's cards.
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
 * @returns the name and the tab it comes from.
 */
export function cardName(tabs: readonly NamedTab[], ordinal: number, copy: CardNameCopy): CardName {
  const named = tabs.find(tab => tab.kind !== GRID_KIND)
  if (named === undefined) return { name: copy.blank(ordinal), namedBy: undefined }
  return { name: tabs.length > 1 ? copy.many(named.title, tabs.length) : named.title, namedBy: named.id }
}
