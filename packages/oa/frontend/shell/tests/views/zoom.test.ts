import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { openShell } from '../browser.ts'

const BUTTON = '[data-id="oa:canvas.zoom"]'
const FIELD = 'input.oa-zoom-value'

async function open(t: TestContext) {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  await page.locator(BUTTON).click()
  await page.locator(FIELD).click()
  return {
    page, errors,
    shown: () => page.locator(BUTTON).textContent(),
    /** Longer than any flight of the camera. */
    async settled() {
      await page.waitForTimeout(600)
      return page.evaluate(() => Math.round(window.shell.layout.boards[0]!.canvas.camera.zoom * 100))
    },
  }
}

test('a number typed but not applied is dropped by a zoom key, even when the field is left before the flight ends', async (t) => {
  const { page, errors, shown, settled } = await open(t)
  await page.keyboard.type('80')
  await page.keyboard.press('Enter')
  assert.equal(await settled(), 80)
  await page.keyboard.type('147')
  await page.keyboard.press('Meta+Shift+Digit0')
  assert.equal(await page.locator(FIELD).inputValue(), '80%')
  await page.mouse.click(300, 400)
  assert.equal(await settled(), 100)
  assert.equal(await shown(), '100')
  assert.deepEqual(errors, [])
})

test('a number typed and left for the canvas is applied', async (t) => {
  const { page, shown, settled } = await open(t)
  await page.keyboard.type('147')
  await page.mouse.click(300, 400)
  assert.equal(await settled(), 147)
  assert.equal(await shown(), '147')
})

test('the button that opened a panel closes it after the bars were built anew', async (t) => {
  const { page } = await open(t)
  await page.evaluate(() => { document.dispatchEvent(new Event('oa:menu.dismiss')) })
  await page.locator('[data-id="oa:app.notifications"]').click()
  assert.equal(await page.locator('[data-oa-notice-center]').count(), 1)
  await page.evaluate(() => { window.dispatchEvent(new Event('resize')) })
  await page.locator('[data-id="oa:app.notifications"]').click()
  assert.equal(await page.locator('[data-oa-notice-center]').count(), 0)
})
