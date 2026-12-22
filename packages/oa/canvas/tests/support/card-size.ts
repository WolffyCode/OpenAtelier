/** Sizing a card by its corner, for suites that look at a card's body in the sizes it has to work in. */
import type { Locator, Page } from 'playwright'
import { expect } from 'vitest'

/** The size a new card of a conversation gets, and the smallest it can have. */
export const cardSizes = [{ width: 440, height: 360 }, { width: 260, height: 180 }] as const

/**
 * Drag a card's corner until it has the wanted size.
 * @param page - the window.
 * @param card - the card.
 * @param size - its new size on the canvas at 100%.
 */
export async function resizeCard(page: Page, card: Locator, size: { readonly width: number; readonly height: number }): Promise<void> {
  const box = await card.boundingBox()
  if (box === null) throw new Error('The card is not drawn')
  const corner = { x: box.x + box.width - 3, y: box.y + box.height - 3 }
  await page.mouse.move(corner.x, corner.y)
  await page.mouse.down()
  await page.mouse.move(box.x + size.width - 3, box.y + size.height - 3, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await card.boundingBox())?.width ?? 0)).toBe(size.width)
}
