import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '../src/index.ts'

const open = testPage('https://browser.test/', {
  entry: 'tests/fixture.ts', globalName: 'fixture', viewport: { width: 890, height: 456 },
})

test('each page gets its own secure document and captures errors from the start of navigation', async (t) => {
  const first = await open(async (page) => {
    await page.addInitScript(() => { throw new Error('during navigation') })
  })
  t.after(() => first.page.close())
  assert.deepEqual(first.errors.map(error => error.message), ['during navigation'])
  await first.page.evaluate(() => localStorage.setItem('first', 'yes'))

  const { page, errors } = await open()
  t.after(() => page.close())
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'fixture').initial), [890, 456, true])
  assert.equal(await page.evaluate(() => localStorage.getItem('first')), null)
  assert.deepEqual(errors, [])
})
