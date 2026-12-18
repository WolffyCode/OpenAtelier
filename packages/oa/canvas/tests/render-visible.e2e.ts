/**
 * Only the cards near the view are drawn (开发员丙, C11, 画布交互规格 7): a card far out of sight is destroyed and comes
 * back as it was — its conversation, what was half typed, where it was scrolled — because all of it lives in the
 * models; a card just beyond the edge is drawn already; `ctx.canvas.view` says which cards are in sight and looked at.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, editor, newChat, openCanvas, reply, say } from './support/composition-window.ts'

interface CanvasView {
  readonly visible: readonly string[]
  readonly seen: readonly string[]
}

const viewOf = (page: Page): Promise<CanvasView> => page.evaluate<CanvasView>('window.__OA_PROBE__.view()')

/** ⇧⌘ + drag across the empty canvas: the world follows the pointer. */
async function pan(page: Page, dx: number, times: number) {
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  for (let time = 0; time < times; time += 1) {
    const from = dx < 0 ? 1300 : 100
    await page.mouse.move(from, 860)
    await page.mouse.down()
    await page.mouse.move(from + dx, 860, { steps: 8 })
    await page.mouse.up()
  }
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
}

it('destroys a card far out of sight and brings it back with its conversation, half-typed words and scroll', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  for (let turn = 0; turn < 4; turn += 1) {
    await say(page, 'Scroll through conversation turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  await page.keyboard.insertText('半句话')
  const { first, second } = await addSecondCard(page)
  const firstId = await first.getAttribute('data-oa-card') ?? ''
  const port = first.locator('[data-conversation-scroll]')
  await port.evaluate((element) => { element.scrollTop = 60 })
  const scrolled = await port.evaluate(element => element.scrollTop)
  expect(scrolled).toBeGreaterThan(0)
  await expect.poll(async () => (await viewOf(page)).visible).toContain(firstId)
  // Three screens to the left: the first card is gone from the page; the focused one stays drawn wherever it is.
  await pan(page, -1200, 3)
  await expect.poll(() => first.count()).toBe(0)
  expect(await second.count()).toBe(1)
  expect((await viewOf(page)).visible).not.toContain(firstId)
  await pan(page, 1200, 3)
  await first.waitFor()
  // Back as it was: the replies at once, no reading of the conversation again, the words and the scroll where they were.
  expect(await first.locator('p').filter({ hasText: reply }).count()).toBe(4)
  expect(await first.locator(editor).textContent()).toContain('半句话')
  await expect.poll(() => port.evaluate(element => element.scrollTop)).toBeCloseTo(scrolled, -1)
})

it('draws a card just beyond the edge before it shows, and looks at a card more than half in sight for a second', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const firstId = await first.getAttribute('data-oa-card') ?? ''
  const secondId = await second.getAttribute('data-oa-card') ?? ''
  await expect.poll(async () => (await viewOf(page)).seen.toSorted(), { timeout: 4000 }).toEqual([firstId, secondId].toSorted())
  // The first card goes just past the left edge: out of sight, not looked at, still drawn.
  const box = await first.boundingBox()
  if (box === null) throw new Error('no card')
  await pan(page, -Math.ceil(box.x + box.width + 40), 1)
  await expect.poll(async () => (await viewOf(page)).visible).not.toContain(firstId)
  expect((await viewOf(page)).seen).not.toContain(firstId)
  expect(await first.count()).toBe(1)
})
