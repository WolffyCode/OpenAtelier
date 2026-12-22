/** Conversation cards of the sizes that matter. */
import { expect } from 'vitest'
import type { openCanvas } from '../../../canvas/tests/support/composition-window.ts'

type Page = Awaited<ReturnType<typeof openCanvas>>['page']
type Locator = ReturnType<Page['locator']>

/** The size a new card gets, and the one the smallest card of a conversation has. */
export const CARD_SIZES = [{ width: 440, height: 360 }, { width: 260, height: 180 }]

/** Drag a card's corner until it has the wanted size.
 * @param page - the window.
 * @param card - the card.
 * @param size - the wanted size.
 */
export async function resizeCard(page: Page, card: Locator, size: { width: number; height: number }): Promise<void> {
  const box = await card.boundingBox()
  if (box === null) throw new Error('The card is not drawn')
  const corner = { x: box.x + box.width - 3, y: box.y + box.height - 3 }
  await page.mouse.move(corner.x, corner.y)
  await page.mouse.down()
  await page.mouse.move(box.x + size.width - 3, box.y + size.height - 3, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await card.boundingBox())?.width ?? 0)).toBe(size.width)
}
