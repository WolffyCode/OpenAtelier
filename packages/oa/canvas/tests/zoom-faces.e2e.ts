/**
 * Cards seen from far away (开发员丙, 画布交互规格 2, S6 6, C1 + C5): 30%～50% view only, the content drawn but taking no
 * input, the card moved from anywhere on it, its head buttons working; below 30% a summary face in screen pixels; below
 * 15% a block of the kind's color. A face or the cover is clicked to focus the card, right-clicked for the card menu,
 * double-clicked to fly back to 100% with the card in the middle. A pinned card stays as it is.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, cards, focus, newChat, openCanvas, bringHeadDown } from './support/composition-window.ts'

const tierOf = (page: Page) => page.locator('[data-oa-canvas]').getAttribute('data-oa-tier')
const zoomOf = (page: Page) => page.locator('[data-oa-world]').evaluate(element => new DOMMatrix(getComputedStyle(element).transform).a)

async function zoomOutBy(page: Page, steps: number) {
  for (let step = 0; step < steps; step += 1) await page.keyboard.press('Meta+Shift+Minus')
}

async function centerOf(target: Locator) {
  const box = await target.boundingBox()
  if (box === null) throw new Error('not drawn')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height }
}

it('draws a card view only from 50% down to 30%: no input, moved from anywhere, head buttons work (C5)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.insertText('半句话')
  const { first, second } = await addSecondCard(page)
  await zoomOutBy(page, 6)
  await expect.poll(() => tierOf(page)).toBe('view')
  expect(await first.getAttribute('data-oa-face')).toBe('view')
  // The content is still drawn, inert, and nothing in it holds the keyboard.
  const body = first.locator('[data-oa-card-body]')
  expect(await body.count()).toBe(1)
  expect(await body.evaluate(element => element.closest('[inert]') !== null)).toBe(true)
  expect(await page.locator(focus).count()).toBe(0)
  // A click on the first card's body focuses it; a press on the body moves the card.
  const cover = first.locator('[data-oa-view-cover]')
  await cover.click()
  await expect.poll(() => first.getAttribute('data-focused')).toBe('')
  expect(await second.getAttribute('data-focused')).toBeNull()
  const before = await centerOf(first)
  await page.mouse.move(before.x, before.y)
  await page.mouse.down()
  await page.mouse.move(before.x + 40, before.y + 30, { steps: 6 })
  await page.mouse.up()
  const after = await centerOf(first)
  expect(after.x - before.x).toBeCloseTo(40, 0)
  expect(after.y - before.y).toBeCloseTo(30, 0)
  // The head's buttons still work: Maximize fills the canvas with the card, drawn as usual and taking input again.
  await first.getByRole('button', { name: 'Maximize', exact: true }).click()
  await expect.poll(() => first.getAttribute('data-maximized')).toBe('')
  expect(await first.getAttribute('data-oa-face')).toBeNull()
  expect(await body.evaluate(element => element.closest('[inert]') !== null)).toBe(false)
  // One tab: its head comes down from the window's top edge (卡片实现规格 7).
  await bringHeadDown(page)
  await first.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect.poll(() => first.getAttribute('data-oa-face')).toBe('view')
  // A double click flies back to 100% with the card in the middle, and what was typed is still there.
  await cover.dblclick()
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
  expect(await tierOf(page)).toBe('normal')
  // The middle of the canvas the bars leave free: the top row's 40, the right and the bottom bar are not part of it
  // (C2, ctx.barInsets).
  const stage = await page.locator('[data-oa-canvas]').evaluate((element) => {
    const area = element.getBoundingClientRect()
    const inset = (name: string) => Number.parseFloat(getComputedStyle(element).getPropertyValue(name)) || 0
    const [top, right, bottom, left] = [inset('--oa-bar-top'), inset('--oa-bar-right'), inset('--oa-bar-bottom'), inset('--oa-bar-left')]
    return { x: area.left + left + (area.width - left - right) / 2, y: area.top + top + (area.height - top - bottom) / 2 }
  })
  const landed = await centerOf(first)
  expect(Math.abs(landed.x - stage.x)).toBeLessThan(2)
  expect(Math.abs(landed.y - stage.y)).toBeLessThan(2)
  expect(await first.getAttribute('data-oa-face')).toBeNull()
  expect(await first.locator('[data-composer-input]').textContent()).toContain('半句话')
})

it('draws a summary face below 30% and a block of color below 15%, each standing for the card (C1)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.insertText('半句话')
  const card = page.locator(cards)
  const full = await centerOf(card)
  await zoomOutBy(page, 8)
  await expect.poll(() => tierOf(page)).toBe('summary')
  const face = card.locator('[data-oa-summary-face="summary"]')
  await face.waitFor()
  // The content is gone behind the face; the face is the card's size on the screen and its words are 13 and 11 pixels.
  expect(await card.locator('[data-oa-card-body]').count()).toBe(0)
  const drawn = await centerOf(face)
  expect(drawn.width).toBeCloseTo(full.width * 0.2, 0)
  expect(drawn.height).toBeCloseTo(full.height * 0.2, 0)
  expect(await face.locator('[data-oa-summary-name]').textContent()).toBe('New session')
  expect(await face.locator('[data-oa-summary-line]').textContent()).toBe('Chat')
  const sizes = await face.evaluate((element) => {
    const name = element.querySelector('[data-oa-summary-name]')
    const line = element.querySelector('[data-oa-summary-line]')
    return [name, line].map(text => text === null ? 0 : text.getBoundingClientRect().height)
  })
  expect(sizes[0]).toBeGreaterThan(14)
  expect(sizes[1]).toBeGreaterThan(12)
  // A right click opens the card menu.
  await face.click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  await page.keyboard.press('Escape')
  await zoomOutBy(page, 1)
  await expect.poll(() => tierOf(page)).toBe('block')
  const block = card.locator('[data-oa-summary-face="block"]')
  await block.waitFor()
  expect(await block.locator('[data-oa-summary-name]').count()).toBe(0)
  // A double click flies back to 100%; the conversation comes back with what was typed.
  await block.dblclick()
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
  await card.locator('[data-composer-input]').waitFor()
  expect(await card.locator('[data-composer-input]').textContent()).toContain('半句话')
})

it('keeps a pinned card as it is whatever the zoom (C1)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await second.getByRole('button', { name: 'Pin to screen', exact: true }).click()
  await expect.poll(() => second.getAttribute('data-pinned')).toBe('')
  await zoomOutBy(page, 8)
  await expect.poll(() => tierOf(page)).toBe('summary')
  await first.locator('[data-oa-summary-face]').waitFor()
  expect(await second.getAttribute('data-oa-face')).toBeNull()
  expect(await second.locator('[data-oa-card-body]').count()).toBe(1)
  expect(await second.locator('[data-oa-summary-face]').count()).toBe(0)
})
