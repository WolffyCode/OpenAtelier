/**
 * Where a close question grows from on screen (卡片实现规格 8.1 第 3 条, 第 18 节): the card's close button in its header,
 * or the × of the tab being closed.
 * @module
 */
import type { ConfirmAnchor } from '@openatelier/shell/client/contract'
import type { CloseOrigin } from '../card-closing.ts'

/**
 * The close button of a card or of one of its tabs, as drawn now.
 * @param document - the window's document.
 * @param origin - the card, and the tab when one tab closes.
 * @returns its screen rectangle; undefined while the card or the tab is not drawn.
 */
export function closeAnchorIn(document: Document, origin: CloseOrigin): ConfirmAnchor | undefined {
  const card = document.querySelector(`[data-oa-card="${CSS.escape(origin.cardId)}"]`)
  const selector = origin.tabId === undefined ? '[data-oa-card-close]' : `[data-tab="${CSS.escape(origin.tabId)}"] [data-oa-tab-close]`
  const button = card?.querySelector(selector)
  if (!(button instanceof HTMLElement)) return undefined
  const box = button.getBoundingClientRect()
  return { x: box.x, y: box.y, width: box.width, height: box.height }
}
