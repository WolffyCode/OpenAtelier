/**
 * Where a card is from the view (S12 5.1, 「已经开着」): which ninth of the screen its middle is toward, past the
 * edges too, and whether any of it shows. The search panel's chooser writes it as「左边」「右上」「在屏幕外」.
 * @module
 */
import type { CardSight } from '../contract.ts'
import type { WorldRect } from './world.ts'

const THIRD = 1 / 3

function sideAlong(middle: number, start: number, length: number): 'before' | 'middle' | 'after' {
  if (middle < start + length * THIRD) return 'before'
  return middle > start + length * (1 - THIRD) ? 'after' : 'middle'
}

/**
 * @param card - the card's world rectangle.
 * @param view - the world rectangle the canvas area shows.
 * @returns the side its middle is toward and whether it shows.
 */
export function sightOf(card: WorldRect, view: WorldRect): CardSight {
  const across = sideAlong(card.x + card.w / 2, view.x, view.w)
  const down = sideAlong(card.y + card.h / 2, view.y, view.h)
  const vertical = { before: 'top', middle: '', after: 'bottom' }[down]
  const horizontal = { before: 'left', middle: '', after: 'right' }[across]
  const side = [vertical, horizontal].filter(part => part !== '').join('-') || 'center'
  const isOnScreen = card.x < view.x + view.w && view.x < card.x + card.w && card.y < view.y + view.h && view.y < card.y + card.h
  return { side: side as CardSight['side'], isOnScreen }
}
