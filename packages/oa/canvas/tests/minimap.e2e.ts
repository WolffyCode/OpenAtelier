/**
 * The minimap (开发员丙, C4, S11 1.7): it comes up while the canvas is dragged with ⇧⌘ or a card is moved, maps every
 * card and the view, fitted into 220 × 140 with 8 around, in the corner nearest the zoom chip on its bar, 12 in from
 * the bars; a second after the move stops it fades away.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, headerPoint, newChat, openCanvas } from './support/composition-window.ts'

const minimap = (page: Page) => page.locator('[data-oa-minimap]')

it('comes up while the canvas is dragged with ⇧⌘, maps both cards in the zoom chip\'s corner, and fades a second after', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await addSecondCard(page)
  expect(await minimap(page).count()).toBe(0)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(700, 800)
  await page.mouse.down()
  await page.mouse.move(600, 760, { steps: 6 })
  await expect.poll(() => minimap(page).getAttribute('data-oa-minimap')).toBe('shown')
  expect(await minimap(page).locator('[data-oa-minimap-card]').count()).toBe(2)
  expect(await minimap(page).locator('[data-oa-minimap-card="focused"]').count()).toBe(1)
  const box = await minimap(page).boundingBox()
  if (box === null) throw new Error('not drawn')
  // Fitted into 220 × 140 with 8 around; one side fills the box.
  expect(box.width).toBeLessThanOrEqual(236.5)
  expect(box.height).toBeLessThanOrEqual(156.5)
  expect(box.width > 235 || box.height > 155).toBe(true)
  // The zoom chip ends the top row's right end: the minimap takes the top-right corner, 12 under the top row and 12 in
  // from the window's right edge, where no side bar is (C2: the shell's bar insets).
  expect(box.y).toBeCloseTo(40 + 12, 0)
  expect(box.x + box.width).toBeCloseTo((page.viewportSize()?.width ?? 0) - 12, 0)
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  expect(await minimap(page).getAttribute('data-oa-minimap')).toBe('shown')
  await expect.poll(() => minimap(page).getAttribute('data-oa-minimap'), { timeout: 3000 }).toBe('fading')
  await expect.poll(() => minimap(page).count(), { timeout: 3000 }).toBe(0)
})

it('comes up while a card is moved by its header', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator('[data-oa-card]').first()
  const head = await headerPoint(card)
  await page.mouse.move(head.x, head.y)
  await page.mouse.down()
  await page.mouse.move(head.x + 80, head.y + 120, { steps: 6 })
  await expect.poll(() => minimap(page).getAttribute('data-oa-minimap')).toBe('shown')
  await page.mouse.up()
  await expect.poll(() => minimap(page).count(), { timeout: 3000 }).toBe(0)
})
