import { MIN_SIZE } from '@openatelier/frontend-card'
import type { CanvasRecord } from '../src/types.ts'

/** Whether every reference in a canvas resolves. The shared records cannot express most violations, but these functions can. */
export function isConsistent({ id, cards, closed, focus }: CanvasRecord) {
  const all = [...cards, ...closed]
  const ids = [id, ...all.flatMap(card => [card.id, ...card.tabs.map(tab => tab.id)])]
  return new Set(ids).size === ids.length
    && all.every(card => card.tabs.some(tab => tab.id === card.selected) && card.w >= MIN_SIZE.w && card.h >= MIN_SIZE.h)
    && cards.filter(card => card.maximized).length <= 1
    && (focus === undefined || cards.some(card => card.id === focus))
}
