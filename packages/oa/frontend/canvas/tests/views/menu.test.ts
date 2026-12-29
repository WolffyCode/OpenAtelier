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

for (const [cover, expected] of [['menu', ['oa:offered']], ['dialog', []]] as const) {
  test(`with a ${cover} open, only the keys of what the menu offers run`, async (t) => {
    const { page } = await openCanvas()
    t.after(() => page.close())
    await page.evaluate((cover) => { window.openCovered(cover) }, cover)
    // Also while a value is being typed above the rows.
    if (cover === 'menu') await page.locator('.oa-menu input').click()
    for (const key of ['Digit0', 'Digit1', 'KeyD']) await page.keyboard.press('Shift+Meta+' + key)
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'ran') as string[]), expected)
  })
}

test('a press outside a choice menu keeps the keyboard on its button, or moves it to the field pressed', async (t) => {
  const { page, box, count } = await openCanvas()
  t.after(() => page.close())
  await page.evaluate(() => { window.openChoices() })
  const press = async (selector: string) => {
    const at = await box(selector)
    await page.mouse.click(at.x + 20, at.y + at.height / 2)
  }
  const focused = () => page.evaluate(() => document.activeElement!.id)
  await press('#choice')
  assert.equal(await count('.oa-choice-menu'), 1)
  await press('h1')
  assert.deepEqual([await count('.oa-menu'), await focused()], [0, 'choice'])
  await page.keyboard.press('ArrowDown')
  assert.equal(await count('.oa-choice-menu'), 1)
  await press('#other')
  assert.deepEqual([await count('.oa-menu'), await focused()], [0, 'other'])
})
