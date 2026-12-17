/**
 * What lies over the canvas while a card is dragged (开发员丙, 拖出页签的长帧): the card header under the pointer is
 * found from the model, and the bars, menus and panels over the canvas are read once a drag starts moving and again
 * when a bar peeks out or goes back (the shell's barVisibility), so a drag never asks the page on its own frames. With
 * all the bars hidden, a card dragged to the window's left edge brings the left bar out; resting on that bar, over
 * another card's header, merges nothing until the bar has gone back.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, headerPoint, newChat, openCanvas } from './support/composition-window.ts'

/** How long a rest at the window's edge takes to bring a hidden bar out, its slide, and some room (S11 1.4). */
const PEEK_WAIT_MS = 300 + 160 + 200
/** How long a bar stays out once the pointer has left it, and some room. */
const UNPEEK_WAIT_MS = 1000 + 300
/** How long resting on a header takes to show the merge, and some room (spec 4-09). */
const MERGE_WAIT_MS = 120 + 280

const mergeShown = (page: Page) => page.locator('[data-oa-merge-insert]').count()

it('merges nothing under a bar that a drag brought out at the edge, and merges again once the bar has gone back', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  // Only a bar with buttons peeks out: Search goes to the left bar, after the cards are placed, so the first card's
  // header lies where that bar comes out.
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name: /^Search/u }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to' }).hover()
  await page.getByRole('menuitemradio', { name: 'Left bar' }).click()
  await page.locator('[data-oa-bar="left"]').waitFor()
  // A growing range keeps the camera from scrolling left while the pointer rests at the window's left edge.
  await page.evaluate(() => window.__OA_PROBE__.setMode('right'))
  await page.mouse.move(800, 500)
  await page.keyboard.press('Shift+Meta+Backslash')
  await expect.poll(() => page.locator('[data-oa-bar="left"]').count()).toBe(0)
  const firstHead = await first.locator('[data-oa-card-head]').first().boundingBox()
  if (firstHead === null) throw new Error('no header')
  // A spot on the first card's header that the left bar, 44 wide, covers once it is out.
  const underBar = { x: Math.max(firstHead.x + 10, 30), y: firstHead.y + firstHead.height / 2 }
  expect(underBar.x).toBeLessThan(44)

  const grab = await headerPoint(second)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x - 40, grab.y + 40, { steps: 6 })
  // With no bar out, the spot is the first card's header: resting there shows the merge.
  await page.mouse.move(underBar.x, underBar.y, { steps: 12 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await mergeShown(page)).toBe(1)

  // Rest at the edge: the left bar comes out over the cards.
  await page.mouse.move(2, underBar.y, { steps: 4 })
  const leftBar = page.locator('[data-oa-bar="left"][data-oa-peek]')
  await leftBar.waitFor()
  await page.waitForTimeout(PEEK_WAIT_MS)
  expect(await mergeShown(page)).toBe(0)
  // Back on the same spot, now under the bar: no merge.
  await page.mouse.move(underBar.x, underBar.y, { steps: 4 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await leftBar.count()).toBe(1)
  expect(await mergeShown(page)).toBe(0)

  // Off the bar until it goes back, then onto the spot again: the header is the first card's once more.
  await page.mouse.move(600, underBar.y + 200, { steps: 6 })
  await expect.poll(() => leftBar.count(), { timeout: UNPEEK_WAIT_MS + 2000 }).toBe(0)
  await page.mouse.move(underBar.x, underBar.y, { steps: 12 })
  await page.waitForTimeout(MERGE_WAIT_MS)
  expect(await mergeShown(page)).toBe(1)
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
