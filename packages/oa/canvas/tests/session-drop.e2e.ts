/** A dropped session opens exactly one card at the preview, never above another card. */
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, say } from './support/composition-window.ts'

it('places the new chat at the preview on a zoomed canvas and clears a rejected or cancelled drop', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'open this session')
  await page.getByText('script completed', { exact: false }).first().waitFor()
  const session = await page.evaluate(() => window.__OA_PROBE__.sessions()[0]?.[1])
  if (!session) throw new Error('Missing session')
  const source = page.locator(cards).first()
  const canvas = page.locator('[data-oa-canvas]')
  const preview = page.locator('[data-session-preview]')
  const dataTransfer = await page.evaluateHandle((id) => {
    const transfer = new DataTransfer()
    transfer.setData('application/x-dsh-session', id)
    return transfer
  }, session)
  const point = { clientX: 1050, clientY: 350, dataTransfer }
  await page.mouse.move(point.clientX, point.clientY)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  await source.dispatchEvent('dragstart', { dataTransfer })
  await canvas.dispatchEvent('dragover', point)
  await preview.waitFor()
  await source.dispatchEvent('dragover', point)
  await preview.waitFor({ state: 'detached' })
  await canvas.dispatchEvent('dragover', point)
  await preview.waitFor()
  await source.dispatchEvent('dragend', { dataTransfer })
  await preview.waitFor({ state: 'detached' })
  expect(await page.locator(cards).count()).toBe(1)
  const original = await source.getAttribute('data-oa-card')
  if (!original) throw new Error('Missing source card')
  await source.dispatchEvent('dragstart', { dataTransfer })
  await canvas.dispatchEvent('dragover', point)
  const originalCard = page.locator('[data-oa-card="' + original + '"]')
  const previous = await originalCard.boundingBox()
  const box = await preview.boundingBox()
  if (!box) throw new Error('Missing drop preview')
  await canvas.dispatchEvent('drop', point)
  await preview.waitFor({ state: 'detached' })
  await expect.poll(() => page.evaluate(() => window.__OA_PROBE__.sessions().map(([, id]) => id))).toEqual([session, session])
  const added = page.locator(cards + ':not([data-oa-card="' + original + '"])')
  await expect.poll(async () => {
    const actual = await added.boundingBox()
    if (!actual) return false
    return Math.abs(actual.x - box.x) <= 1 && Math.abs(actual.y - box.y) <= 1
      && Math.abs(actual.width - box.width) <= 1 && Math.abs(actual.height - box.height) <= 1
  }).toBe(true)
  expect(await page.locator(cards).count()).toBe(2)
  expect(await originalCard.boundingBox()).toEqual(previous)
  await dataTransfer.dispose()
})
