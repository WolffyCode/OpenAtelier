/** The shortcuts page in the whole window: its key opens it, a changed key works at once, and the frame keeps its width. */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas } from '../../canvas/tests/support/composition-window.ts'

const row = (page: Page, id: string): Locator => page.locator(`[data-oa-shortcut="${id}"]`)
const keysOf = async (page: Page, id: string): Promise<string> => (await row(page, id).locator('kbd').allInnerTexts()).join('')
const change = (page: Page, id: string): Promise<void> => row(page, id).getByRole('button', { name: /: / }).last().click()

it('changes a key that then works on the canvas, and takes one from another command', async () => {
  const { page } = await openCanvas()
  await page.keyboard.press('Meta+Slash')
  await row(page, 'canvas.newCard').waitFor()
  expect(await page.getByRole('dialog').count()).toBe(1)
  await change(page, 'canvas.newCard')
  const frame = row(page, 'canvas.newCard').locator('[data-recording]')
  const widths = [(await frame.boundingBox())?.width]
  for (const key of ['Control', 'Alt', 'Shift', 'Meta']) {
    await page.keyboard.down(key)
    widths.push((await frame.boundingBox())?.width)
  }
  expect(await keysOf(page, 'canvas.newCard')).toBe('⌃⌥⇧⌘')
  for (const key of ['Meta', 'Shift', 'Alt', 'Control']) await page.keyboard.up(key)
  expect(new Set(widths).size).toBe(1)
  await page.keyboard.press('Meta+Shift+KeyE')
  await page.getByRole('button', { name: 'Take it' }).click()
  await expect.poll(() => keysOf(page, 'canvas.newCard')).toBe('⇧⌘E')
  expect(await keysOf(page, 'canvas.createDefault')).toBe('')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  const cards = page.locator('[data-oa-card]')
  const before = await cards.count()
  await page.keyboard.press('Meta+Shift+KeyD')
  await page.keyboard.press('Meta+Shift+KeyE')
  await expect.poll(() => cards.count()).toBe(before + 1)
})
