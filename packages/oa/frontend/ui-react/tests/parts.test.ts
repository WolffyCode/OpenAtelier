import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const load = testPage('https://parts.test/', { entry: 'tests/page.tsx' })
/** @param expected - What the page reports for an investigation. */
async function open(t: TestContext, expected: string[] = []) {
  const { page, errors } = await load()
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors.map(error => error.message), expected)
  })
  return { page, presses: () => page.evaluate(() => window.parts.state.presses) }
}

test('a value is picked from its list with the pointer and with the keyboard', async (t) => {
  const { page } = await open(t)
  await page.getByRole('button', { name: '模式: 无限画布' }).click()
  await page.getByRole('menuitemradio', { name: '向右扩展' }).or(page.getByRole('menuitem', { name: '向右扩展' })).click()
  const field = page.getByRole('button', { name: '模式: 向右扩展' })
  await field.focus()
  await page.keyboard.press('ArrowDown')
  await page.locator('[data-oa-menu]').waitFor()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '模式: 无限画布' }).waitFor()
  assert.equal(await page.locator('[data-oa-menu]').count(), 0)
})

test('a switch and an answer hand over the press itself', async (t) => {
  const { page, presses } = await open(t)
  await page.getByRole('switch', { name: '跟随' }).click()
  assert.equal(await page.getByRole('switch', { name: '跟随' }).getAttribute('aria-checked'), 'true')
  await page.getByRole('button', { name: '删掉…' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: '删掉' }).click()
  assert.deepEqual(await presses(), [true, true])
})

test('a question keeps the keyboard, Escape cancels it, and the focus goes back', async (t) => {
  const { page, presses } = await open(t)
  const focused = () => page.evaluate(() => document.activeElement?.textContent)
  await page.getByRole('button', { name: '删掉…' }).click()
  assert.equal(await focused(), '取消')
  for (const next of ['删掉', '取消', '删掉']) {
    await page.keyboard.press('Tab')
    assert.equal(await focused(), next)
  }
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').waitFor({ state: 'detached' })
  assert.equal(await focused(), '删掉…')
  assert.deepEqual(await presses(), [])
})

test('what was drawn leaves with its place', async (t) => {
  const { page } = await open(t)
  await page.evaluate(() => { window.parts.unmount() })
  assert.equal(await page.evaluate(() => document.body.innerText.trim()), '')
})

test('what cannot be drawn, at first or later, is reported and told to its owner once', async (t) => {
  const { page } = await open(t, ['cannot be drawn', 'cannot be drawn'])
  const failures = () => page.evaluate(() => window.parts.state.failures)
  const places = await page.evaluate(() => document.body.childElementCount)
  await page.evaluate(() => { window.parts.mountBroken(true) })
  assert.equal(await failures(), 1)
  await page.evaluate(() => { window.parts.mountBroken(false) })
  assert.equal(await failures(), 1)
  await page.getByRole('button', { name: '弄坏' }).click()
  assert.equal(await failures(), 2)
  assert.equal(await page.evaluate(() => document.body.childElementCount), places)
})
