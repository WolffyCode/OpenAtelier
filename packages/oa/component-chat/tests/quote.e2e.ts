/** A selection goes to the input of the same conversation. */
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas, reply, say } from '../../canvas/tests/support/composition-window.ts'

it('quotes selected reply text in the current draft without submitting it', { timeout: 120_000 }, async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'hello')
  const card = page.locator(cards).first()
  const line = card.locator('p').filter({ hasText: reply }).first()
  await line.waitFor()
  const box = await line.boundingBox()
  if (box === null) throw new Error('No reply to select')
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 62, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
  const selected = await page.evaluate(() => window.getSelection()?.toString())
  expect(selected).toBeTruthy()
  await page.locator('[data-selection-action-bar]').getByRole('button', { name: 'Quote text', exact: true }).click()
  const quote = card.locator(editor).locator('[data-quote-preview-text]')
  await quote.waitFor()
  expect(await quote.textContent()).toBe(selected)
  const shots = process.env.OA_FILES_SHOTS
  if (shots) await page.screenshot({ path: join(shots, 'quote.png') })
})
