/**
 * How a place on the canvas is said (S11 2.10「去哪一张」, S12 5.1「已经开着」): which side of the view its card is on,
 * which of the card's tabs it is, and how it is drawn. The canvas describes the place (`describePlace`) and says it here,
 * so the notice center, the search panel and the canvas's own chooser write every place the same way; and the words
 * around a 「去哪一张」 chooser, which the notice center and the canvas both ask with.
 * @module
 */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardSight, PlaceDescription, PlaceState, PlaceWords, WhereChooserWords } from '../contract.ts'
import type { CanvasLocaleKey } from './locales.ts'

const SIDE_COPY: Readonly<Record<CardSight['side'], CanvasLocaleKey>> = {
  'center': 'place.side.center',
  'left': 'place.side.left',
  'right': 'place.side.right',
  'top': 'place.side.top',
  'bottom': 'place.side.bottom',
  'top-left': 'place.side.topLeft',
  'top-right': 'place.side.topRight',
  'bottom-left': 'place.side.bottomLeft',
  'bottom-right': 'place.side.bottomRight',
}

/** A card on another canvas says nothing of its state: its group already says the canvas is switched to first. */
const STATE_COPY: Readonly<Record<Exclude<PlaceState, 'otherCanvas'>, CanvasLocaleKey>> = {
  seen: 'place.seen',
  offScreen: 'place.offScreen',
  summarized: 'place.summarized',
  maximized: 'place.maximized',
}

/**
 * @param side - a side of the view.
 * @param t - the canvas's copy.
 * @returns 「右上」.
 */
export function wordsOfSide(side: CardSight['side'], t: Translate<CanvasLocaleKey>): string {
  return t(SIDE_COPY[side])
}

/**
 * @param place - the place.
 * @param t - the canvas's copy.
 * @returns where (「左边」, 「左边 · 第 2 个页签」 in a card of several, only which tab on another canvas) and the state.
 */
export function wordsOfPlace(place: PlaceDescription, t: Translate<CanvasLocaleKey>): PlaceWords {
  const state = place.state === 'otherCanvas' ? '' : t(STATE_COPY[place.state])
  return { where: whereOf(place, t), state }
}

function whereOf({ side, sideOfTabs }: PlaceDescription, t: Translate<CanvasLocaleKey>): string {
  const hasTabs = sideOfTabs.count > 1
  if (side === undefined) return hasTabs ? t('place.tab', { n: sideOfTabs.index }) : ''
  const words = wordsOfSide(side, t)
  return hasTabs ? t('place.where', { side: words, n: sideOfTabs.index }) : words
}

/**
 * @param name - what is open.
 * @param count - in how many cards.
 * @param t - the canvas's copy.
 * @returns the words around a 「去哪一张」 chooser.
 */
export function wordsOfWhereChooser(name: string, count: number, t: Translate<CanvasLocaleKey>): WhereChooserWords {
  return {
    head: t('where.head'),
    sub: t('where.sub', { name, count }),
    current: t('where.current'),
    elsewhere: t('where.switch'),
    pick: t('where.pick'),
    go: t('where.go'),
    back: t('where.back'),
  }
}
