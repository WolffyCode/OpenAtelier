/** A drop edits the card under the pointer. The reference stays in the shared draft until sent or removed. */
import { expect, it } from 'vitest'
import { addSecondCard, cards, editor, focus, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

it('drops onto either instance, removes and undoes a reference, then opens the referenced session beside it', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'source session')
  await page.getByText('script completed', { exact: false }).first().waitFor()
  const source = await page.evaluate(() => window.__OA_PROBE__.sessions()[0]?.[1])
  if (!source) throw new Error('No source')
  const { first, second } = await addSecondCard(page)
  await say(page, 'target session')
  await second.getByText('script completed', { exact: false }).first().waitFor()
  const id = await page.evaluate(id => window.__OA_PROBE__.sessions().find(([, value]) => value !== id)?.[1], source)
  if (!id) throw new Error('No target')
  const sourceCard = await first.getAttribute('data-oa-card')
  const target = await second.getAttribute('data-oa-card')
  if (!target || !sourceCard) throw new Error('Missing card')
  expect(await page.evaluate(session => window.__OA_PROBE__.openAgain(session), id)).toBe('opened')
  const third = page.locator(cards + ':not([data-oa-card="' + target + '"]):not([data-oa-card="' + sourceCard + '"])')
  await third.locator(editor).waitFor()
  const dataTransfer = await page.evaluateHandle((value) => {
    const data = new DataTransfer()
    data.setData('application/x-dsh-session', value)
    return data
  }, source)
  const chip = '[data-oa-session-reference]'
  const original = page.locator('[data-oa-card="' + target + '"]')
  for (const receiver of [original, third]) {
    await first.dispatchEvent('dragstart', { dataTransfer })
    await first.locator(editor).dispatchEvent('dragover', { dataTransfer })
    expect(await page.locator('[data-session-drop-active]').count()).toBe(0)
    await receiver.locator(editor).dispatchEvent('dragover', { dataTransfer })
    await receiver.locator('[data-session-drop-active]').waitFor()
    await receiver.locator(editor).dispatchEvent('drop', { dataTransfer })
    await receiver.locator(focus).waitFor()
    await expect.poll(() => page.locator(chip).count()).toBe(2)
    expect(await receiver.locator('[data-composer-session-reference]').isVisible()).toBe(false)
    await receiver.locator(chip).getByRole('button', { name: 'Remove reference' }).click()
    await expect.poll(() => page.locator(chip).count()).toBe(0)
    expect(await page.locator('[data-composer-session-reference]').count()).toBe(0)
  }
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.locator(chip).count()).toBe(2)
  expect(await page.locator(cards).count()).toBe(3)
  await third.locator(chip).getByRole('button').first().click()
  await expect.poll(() => page.evaluate(value => window.__OA_PROBE__.sessions().filter(([, s]) => s === value).length, source)).toBe(2)
  expect(await page.locator(cards).count()).toBe(4)
  await dataTransfer.dispose()
})
