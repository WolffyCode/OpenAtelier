import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openCanvas } from '../browser.ts'

test('a value typed above the rows of a menu is not cut short by the pointer passing over a row', async (t) => {
  const { page } = await openCanvas()
  t.after(() => page.close())
  await page.evaluate(() => { window.openFieldMenu() })
  const applied = () => page.evaluate(() => Reflect.get(window, 'applied') as string[])
  await page.locator('.oa-menu input').click()
  await page.keyboard.type('1')
  await page.locator('.oa-menu button').first().hover()
  assert.deepEqual(await applied(), [])
  await page.keyboard.type('50')
  await page.locator('.oa-menu button').first().click()
  assert.deepEqual(await applied(), ['150', '看全部'])
})

test('without a field in use, the row under the pointer has the focus', async (t) => {
  const { page } = await openCanvas()
  t.after(() => page.close())
  await page.evaluate(() => { window.openFieldMenu() })
  await page.locator('.oa-menu button').last().hover()
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), '回到 100%')
})
