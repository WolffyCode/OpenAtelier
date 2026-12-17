/**
 * Moving the canvas with ⇧⌘ and an arrow (开发员丙, C3b, 画布交互规格 6.1), with the real keyboard: a press moves the
 * view 120 screen pixels; held, the system repeats the key and the view moves on at 900 a second, then comes to rest;
 * while typing the keys stay the input's; a bounded canvas stops at its range and lights that edge; a fixed one does
 * not move and says why. The keys are pressed and held as a person does: ⇧ and ⌘ down, the arrow down, the system's
 * repeats, then each let go.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { focus, newChat, openCanvas } from './support/composition-window.ts'

/** Where the canvas has moved the world, in screen pixels: the world layer's translate. */
async function worldShift(page: Page): Promise<{ x: number; y: number }> {
  const transform = await page.locator('[data-oa-world]').evaluate(element => (element as HTMLElement).style.transform)
  const match = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/u.exec(transform)
  if (match === null) throw new Error('no translate in ' + transform)
  return { x: Number(match[1]), y: Number(match[2]) }
}

/** Off the input, onto the empty canvas, so the keys are the page's. */
async function leaveInput(page: Page) {
  await page.mouse.click(1500, 900)
  await expect.poll(() => page.locator(focus).count()).toBe(0)
}

/** A system waits this long before it repeats a held key… */
const REPEAT_WAIT_MS = 400
/** …then repeats it this often. */
const REPEAT_EVERY_MS = 33

/**
 * Hold ⇧⌘ and an arrow as a person does, the system repeating the arrow while it is down.
 * @param page - the page.
 * @param arrow - the arrow's key.
 * @param holdMs - how long the arrow stays down.
 */
async function holdArrow(page: Page, arrow: string, holdMs: number) {
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  const pressedAt = Date.now()
  await page.keyboard.down(arrow)
  await page.waitForTimeout(REPEAT_WAIT_MS)
  // A key pressed again while down is sent as the system's repeat.
  while (Date.now() - pressedAt < holdMs) {
    await page.keyboard.down(arrow)
    await page.waitForTimeout(REPEAT_EVERY_MS)
  }
  await page.keyboard.up(arrow)
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
}

it('moves the view 120 screen pixels a press, the cards the other way, and shows the minimap while it moves', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await leaveInput(page)
  const before = await worldShift(page)
  await page.keyboard.press('Shift+Meta+ArrowRight')
  await expect.poll(() => page.locator('[data-oa-minimap]').getAttribute('data-oa-minimap')).toBe('shown')
  await expect.poll(async () => (await worldShift(page)).x).toBeCloseTo(before.x - 120, 1)
  expect((await worldShift(page)).y).toBe(before.y)
  await page.keyboard.press('Shift+Meta+ArrowUp')
  await expect.poll(async () => (await worldShift(page)).y).toBeCloseTo(before.y + 120, 1)
})

it('moves on while ⇧⌘↓ is held, about 900 pixels a second, and comes to rest soon after it is let go', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await leaveInput(page)
  const before = await worldShift(page)
  await holdArrow(page, 'ArrowDown', 1000)
  await page.waitForTimeout(250)
  const rested = await worldShift(page)
  await page.waitForTimeout(300)
  expect(await worldShift(page)).toEqual(rested)
  // 120 for the press, then from the first repeat (0.4 s) to the release (1 s) at 900 a second, and the rest: about 696;
  // a busy machine sends the repeats late, so the bounds are wide.
  const moved = before.y - rested.y
  expect(moved).toBeGreaterThan(520)
  expect(moved).toBeLessThan(820)
  expect(rested.x).toBe(before.x)
})

it('leaves ⇧⌘← to the input while typing: the canvas does not move', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.type('select me')
  const before = await worldShift(page)
  await page.keyboard.press('Shift+Meta+ArrowLeft')
  await page.waitForTimeout(300)
  expect(await worldShift(page)).toEqual(before)
  // The input took it: the text to the line's start is selected.
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe('select me')
})

it('stops a canvas growing right at its range, lights the edge pressed toward, and moves on the way it grows (S14 五)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.evaluate(() => window.__OA_PROBE__.setMode('right'))
  await leaveInput(page)
  const before = await worldShift(page)
  await page.keyboard.press('Shift+Meta+ArrowLeft')
  const left = page.locator('[data-oa-bounds-edge="left"]')
  await left.waitFor()
  expect(await worldShift(page)).toEqual(before)
  const lit = await left.boundingBox()
  // The whole left edge of the card area lights: from under the top row of buttons to above the bottom.
  expect(lit?.height).toBeGreaterThan(800)
  await expect.poll(() => left.count(), { timeout: 2000 }).toBe(0)
  await page.keyboard.press('Shift+Meta+ArrowDown')
  const bottom = page.locator('[data-oa-bounds-edge="bottom"]')
  await bottom.waitFor()
  expect(await worldShift(page)).toEqual(before)
  expect((await bottom.boundingBox())?.width).toBeGreaterThan(1500)
  await expect.poll(() => bottom.count(), { timeout: 2000 }).toBe(0)
  await page.keyboard.press('Shift+Meta+ArrowRight')
  await expect.poll(async () => (await worldShift(page)).x).toBeCloseTo(before.x - 120, 1)
  expect(await page.locator('[data-oa-bounds-edge]').count()).toBe(0)
})

it('does not move a fixed canvas: the hint says why and no edge lights', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.evaluate(() => window.__OA_PROBE__.setMode('fixed'))
  await leaveInput(page)
  const before = await worldShift(page)
  await page.keyboard.press('Shift+Meta+ArrowRight')
  const hint = page.locator('[data-oa-toast="hint"]')
  await hint.waitFor()
  expect(await hint.innerText()).toContain('One screen cannot be panned or zoomed')
  expect(await worldShift(page)).toEqual(before)
  expect(await page.locator('[data-oa-bounds-edge]').count()).toBe(0)
})
