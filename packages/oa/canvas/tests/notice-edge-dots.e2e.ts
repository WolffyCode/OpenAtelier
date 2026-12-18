/**
 * The dots at the canvas's edges in the whole window, over the real Host and a scripted model (开发员一, E6; S11 2.6):
 * a conversation waiting for approval with its card panned out of sight gets an amber dot on the edge toward it;
 * pointing at the dot opens its strip with the card's name and 「等你批准」; pressing it flies the card back into sight
 * and the dot goes; once the request is answered in the card, panning away leaves no dot.
 * OA_NOTICE_SHOTS=<directory> saves the steps as pictures.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas, say } from './support/composition-window.ts'

const SHOTS = process.env.OA_NOTICE_SHOTS
const dot = '[data-oa-edge-dot]'
const strip = '[data-oa-edge-strip]'
/** A drag this far pans the card well past the left edge. */
const PAN_PX = 1400

async function shoot(page: Page, name: string) {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** Pan the canvas the card out of sight to the left: ⇧⌘ + drag on an empty part of it (画布交互规格 6). */
async function panAway(page: Page) {
  const viewport = page.viewportSize()
  if (viewport === null) throw new Error('no viewport')
  const y = viewport.height / 2
  const from = viewport.width - 120
  await page.mouse.move(from, y)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.down()
  await page.mouse.move(from - PAN_PX, y, { steps: 20 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
}

it('puts an amber dot at the edge for a card out of sight waiting for approval, and pressing it flies back to the card', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.locator('[aria-label^="Access mode"]').click()
  await page.getByRole('menuitem', { name: 'Read Only' }).click()
  await page.locator(editor).click()
  await say(page, 'scenario-approval')
  // The same request also rolls out of the bell with its own button (S11 2.1); this one is the card's.
  const allow = page.locator(cards).getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const card = page.locator(cards).first()
  // In sight, the card needs no dot.
  expect(await page.locator(dot).count()).toBe(0)
  await panAway(page)
  const amber = page.locator(dot)
  await expect.poll(() => amber.count()).toBe(1)
  expect(await amber.getAttribute('data-level')).toBe('action')
  // The card went off to the left, so the dot sits on the left edge, inside the left bar.
  const bars = await page.evaluate(() => {
    const stage = document.querySelector('[data-oa-canvas]') ?? document.body
    return getComputedStyle(stage).getPropertyValue('--oa-bar-left')
  })
  const box = await amber.boundingBox()
  if (box === null) throw new Error('the dot is not drawn')
  expect(box.x + box.width / 2).toBeCloseTo(Number.parseFloat(bars || '0') + 7, 0)
  await shoot(page, 'dot')
  await amber.hover()
  const opened = page.locator(strip)
  await opened.waitFor()
  expect(await opened.innerText()).toContain('waiting for approval')
  await shoot(page, 'strip')
  await opened.click()
  await expect.poll(() => page.locator(dot).count()).toBe(0)
  await expect.poll(async () => {
    const shown = await card.boundingBox()
    return shown !== null && shown.x >= 0
  }).toBe(true)
  await shoot(page, 'back')
  await allow.click()
  await page.locator('p').filter({ hasText: 'script completed' }).waitFor()
  await panAway(page)
  // Answered in the card, the request is dealt with: no amber dot is left (the reply that followed was read in sight).
  await page.waitForTimeout(500)
  expect(await page.locator(`${dot}[data-level="action"]`).count()).toBe(0)
  // A dot that comes back is not open: its strip waits for the pointer again.
  expect(await page.locator(strip).count()).toBe(0)
  await shoot(page, 'answered')
})
