/**
 * What lies over the canvas while a card is dragged (开发员丙, 拖出页签的长帧): the card header under the pointer is
 * found from the model, and the bars, menus and panels over the canvas are read once a drag starts moving and again
 * when the bars hide or show (the shell's barVisibility), so a drag never asks the page on its own frames. Hidden bars
 * cover nothing; shown again in the middle of a drag, the bar over a card's header takes the merge away.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, headerPoint, newChat, openCanvas, placeBarButtons } from './support/composition-window.ts'

/** How long resting on a header takes to show the merge, and some room (spec 4-09). */
const MERGE_WAIT_MS = 120 + 280

const mergeShown = (page: Page) => page.locator('[data-oa-merge-insert]').count()

it('merges under where a hidden bar would be, and nothing there once ⇧⌘\\ shows the bar in the middle of the drag (S11 1.4 第 8 条)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  // Search goes to the left bar after the cards are placed, so the first card's header lies where that bar is drawn.
  await placeBarButtons(page, [['Search', 'left.start']])
  await page.locator('[data-oa-bar="left"]').waitFor()
  // A growing range keeps the camera from scrolling left while the pointer rests at the window's left edge.
  await page.evaluate(() => window.__OA_PROBE__.setMode('right'))
  await page.mouse.move(800, 500)
  await page.keyboard.press('Shift+Meta+Backslash')
  await page.locator('[data-oa-bar="left"][data-oa-hidden]').waitFor({ state: 'attached' })
  const firstHead = await first.locator('[data-oa-card-head]').first().boundingBox()
  if (firstHead === null) throw new Error('no header')
  // A spot on the first card's header that the left bar, 44 wide, covers while it shows.
  const underBar = { x: Math.max(firstHead.x + 10, 30), y: firstHead.y + firstHead.height / 2 }
  expect(underBar.x).toBeLessThan(44)

  const grab = await headerPoint(second)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x - 40, grab.y + 40, { steps: 6 })
  // The bar hidden covers nothing: the spot is the first card's header, and resting there shows the merge.
  await page.mouse.move(underBar.x, underBar.y, { steps: 12 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await mergeShown(page)).toBe(1)
  // Shown again while the drag goes on: the bar lies over the spot, and resting there merges nothing.
  await page.keyboard.press('Shift+Meta+Backslash')
  await expect.poll(() => page.locator('[data-oa-bar="left"][data-oa-hidden]').count()).toBe(0)
  await page.mouse.move(underBar.x + 4, underBar.y, { steps: 4 })
  await page.mouse.move(underBar.x, underBar.y, { steps: 4 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await mergeShown(page)).toBe(0)
  await page.keyboard.press('Escape')
  await page.mouse.up()
})

it('merges a dragged-out tab into a card drawn smaller on a fixed screen in a smaller window, where it is drawn (C8b)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await first.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => first.getByRole('tab').count()).toBe(2)
  await page.evaluate(() => window.__OA_PROBE__.setMode('fixed'))
  const wide = await second.boundingBox()
  // A smaller window: the range follows it and the cards are drawn to scale (S14 五, 图 13).
  await page.setViewportSize({ width: 1200, height: 760 })
  await expect.poll(async () => (await second.boundingBox())?.width).toBeLessThan(wide?.width ?? 0)
  const drawnHead = await second.locator('[data-oa-card-head]').first().boundingBox()
  if (drawnHead === null || wide === null) throw new Error('not drawn')
  // Near the left end of the header as drawn: the stored place, wider and further right, does not reach here.
  const onDrawnHead = { x: drawnHead.x + 12, y: drawnHead.y + drawnHead.height / 2 }
  expect(onDrawnHead.x).toBeLessThan(wide.x)

  const tab = await first.getByRole('tab').last().boundingBox()
  if (tab === null) throw new Error('no tab')
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(tab.x + tab.width / 2, tab.y + 160, { steps: 8 })
  await page.locator('[data-oa-detached-tab]').waitFor()
  await page.mouse.move(onDrawnHead.x, onDrawnHead.y, { steps: 12 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await second.locator('[data-oa-merge-insert]').count()).toBe(1)
  await page.keyboard.press('Escape')
  await page.mouse.up()
})
