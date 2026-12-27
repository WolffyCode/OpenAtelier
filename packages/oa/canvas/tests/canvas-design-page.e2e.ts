/**
 * The canvas design page of the settings in the whole window: another canvas and the default changed while the window
 * stays where it is, icons dragged to the eight places and off again, and the bars of the picture folded as the window's.
 */
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openAnotherWindow, openCanvas, openCanvasDesign } from './support/composition-window.ts'

const shots = process.env.OA_DESIGN_SHOTS?.trim()
const shoot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' })
}

const place = (design: Locator, edge: string, segment: string): Locator => design.locator(`[data-edge="${edge}"][data-segment="${segment}"]`)
const listed = (design: Locator, id: string): Locator => design.locator(`[data-group] [data-button="${id}"]`)
const idsOn = (design: Locator, edge: string, segment: string) => place(design, edge, segment).locator('[data-button]')
  .evaluateAll(buttons => buttons.map(button => button.getAttribute('data-button')))
/** The buttons drawn on the window's own bar, with how many are folded away. */
const windowBar = (page: Page, edge: string) => page.locator(`[data-oa-bar="${edge}"]`).evaluate(bar => ({
  drawn: [...bar.querySelectorAll('[data-oa-bar-unit]')].map(unit => unit.getAttribute('data-oa-bar-unit')),
  more: bar.querySelector('[data-oa-bar-overflow]')?.getAttribute('aria-label') ?? null,
}))
const nameOf = (page: Page) => page.locator('[data-oa-canvas-name]').innerText()
const row = (design: Locator, name: string): Locator => design.locator('[data-oa-design]').filter({ hasText: name })

/** Drag from one element to a point of another, in steps as a hand does. */
async function drag(page: Page, from: Locator, to: Locator, at: { readonly x: number; readonly y: number }): Promise<void> {
  const [source, target] = [await from.boundingBox(), await to.boundingBox()]
  if (source === null || target === null) throw new Error('nothing to drag between')
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width * at.x, target.y + target.height * at.y, { steps: 8 })
}

it('takes an icon to each of the eight places by dragging, before the one it is let go at, and off again', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  const design = await openCanvasDesign(page)
  const search = listed(design, 'search')
  for (const edge of ['top', 'left', 'right', 'bottom']) {
    for (const segment of ['start', 'end']) {
      await drag(page, search, place(design, edge, segment), { x: 0.5, y: 0.5 })
      expect(await design.locator('[data-segment][data-active]').count()).toBe(8)
      if (edge === 'left') await shoot(page, `drag-${segment}`)
      await page.mouse.up()
      expect(await idsOn(design, edge, segment)).toContain('search')
      expect(await search.getAttribute('data-placed')).toBe('')
    }
  }
  // Between two: the first half of the second one is before it.
  await drag(page, search, idsButton(design, 'notifications'), { x: 0.5, y: 0.2 })
  await page.mouse.up()
  expect(await idsOn(design, 'right', 'start')).toEqual(['settings', 'search', 'notifications'])
  // Lifted and put back by Esc, which leaves the settings open; then let go over the list.
  await drag(page, idsButton(design, 'search'), place(design, 'left', 'end'), { x: 0.5, y: 0.5 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(await idsOn(design, 'right', 'start')).toEqual(['settings', 'search', 'notifications'])
  await drag(page, idsButton(design, 'search'), design.locator('[data-group="system"]'), { x: 0.5, y: 0.5 })
  await page.mouse.up()
  expect(await idsOn(design, 'right', 'start')).toEqual(['settings', 'notifications'])
  expect(await search.getAttribute('data-placed')).toBeNull()
})

/** An icon on a bar of the picture. */
function idsButton(design: Locator, id: string): Locator {
  return design.locator(`[data-segment] [data-button="${id}"]`)
}

it('changes the default and another canvas without leaving the one shown, and every window follows', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  const first = await nameOf(page)
  await page.keyboard.press('Shift+Meta+KeyE')
  await expect.poll(() => nameOf(page)).not.toBe(first)
  const second = await nameOf(page)
  const other = await openAnotherWindow(page, { width: 1440, height: 900 })
  const design = await openCanvasDesign(page)
  expect(await row(design, second).getAttribute('aria-current')).toBe('true')
  // The default: grows right, and an icon more on the left bar.
  await row(design, 'Default').click()
  await design.getByRole('button', { name: 'Canvas mode: Infinite canvas' }).click()
  await page.getByRole('menuitemradio', { name: 'Grow right' }).click()
  await listed(design, 'search').click()
  await place(design, 'left', 'start').click()
  expect(await idsOn(design, 'left', 'start')).toEqual(['search'])
  await shoot(page, 'default')
  // Both canvases follow its bars, in both windows; neither takes its mode.
  await expect.poll(() => windowBar(page, 'left')).toEqual({ drawn: ['search'], more: null })
  await expect.poll(() => windowBar(other, 'left')).toEqual({ drawn: ['search'], more: null })
  expect(await row(design, first).innerText()).toContain('Infinite canvas')
  // The other canvas: its bars hidden and one screen, the window still showing this one with its bars out.
  await row(design, first).click()
  await design.getByRole('button', { name: 'Hide', exact: true }).click()
  await design.getByText('Bars hidden').waitFor()
  await design.getByRole('button', { name: 'Canvas mode: Infinite canvas' }).click()
  await page.getByRole('menuitemradio', { name: 'One screen' }).click()
  await expect.poll(() => row(design, first).innerText()).toContain('One screen')
  expect(await nameOf(page)).toBe(second)
  expect(await windowBar(page, 'left')).toEqual({ drawn: ['search'], more: null })
  // Made the default and taken back.
  await design.getByRole('button', { name: 'Make default' }).click()
  await expect.poll(() => row(design, 'Default').innerText()).toContain('One screen')
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => row(design, 'Default').innerText()).toContain('Grow right')
  await page.keyboard.press('Escape')
  await design.waitFor({ state: 'detached' })
  // A canvas made now starts as the default says.
  await page.keyboard.press('Shift+Meta+KeyE')
  await expect.poll(() => nameOf(page)).not.toBe(second)
  await page.locator('[data-oa-zoom-chip][data-locked]').waitFor()
  expect(await windowBar(page, 'left')).toEqual({ drawn: ['search'], more: null })
})

it('folds what the window\'s own bar folds, counts it from ten on, and finds one among many plugins', async () => {
  const { page } = await openCanvas()
  await page.evaluate(() => { window.__OA_PROBE__.registerBarFixtures(40) })
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  const design = await openCanvasDesign(page)
  const user = design.locator('[data-group="user"]')
  expect(await user.innerText()).toMatch(/41, 0 on the bars/u)
  const target = place(design, 'left', 'start').locator('[data-target]')
  for (let index = 0; index < 26; index += 1) {
    await listed(design, `fixture.bar.${String(index)}`).press('Enter')
    await target.press('Enter')
  }
  await shoot(page, 'many')
  for (const height of [900, 700, 520]) {
    await page.setViewportSize({ width: 1440, height })
    await expect.poll(async () => {
      const drawn = [...await idsOn(design, 'left', 'start'), ...await idsOn(design, 'left', 'end')]
      const more = await place(design, 'left', 'end').locator('[data-folded]').getAttribute('aria-label').catch(() => null)
      const own = await windowBar(page, 'left')
      return JSON.stringify({ drawn, more }) === JSON.stringify(own)
    }).toBe(true)
  }
  const more = place(design, 'left', 'end').locator('[data-folded]')
  // Both bars can still agree on the previous viewport before their resize observers run.
  await expect.poll(() => more.innerText()).toMatch(/^\+1\d$/u)
  await shoot(page, 'folded')
  // Its menu stays in the window, and a row picks the icon up to go elsewhere.
  await more.click()
  const menu = page.getByRole('menu')
  await menu.waitFor()
  const box = await menu.boundingBox()
  expect(box !== null && box.y >= 0 && box.y + box.height <= 520).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Escape')
  await design.getByRole('textbox', { name: 'Find plugins' }).fill('bar.39')
  expect(await user.locator('[data-button]').count()).toBe(1)
  // The list scrolls, the picture staying in sight.
  await design.getByRole('textbox', { name: 'Find plugins' }).fill('')
  await listed(design, 'fixture.bar.9').scrollIntoViewIfNeeded()
  const picture = await place(design, 'top', 'start').boundingBox()
  expect(picture !== null && picture.y > 0).toBe(true)
})
