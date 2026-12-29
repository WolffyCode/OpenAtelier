import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openShell } from '../browser.ts'

for (const client of [false, true]) {
  test(`${client ? 'client reserves' : 'browser keeps'} bare Command-W/T/N even inside an editor`, async (t) => {
    const { page, errors } = await openShell(async (browser) => {
      if (client) await browser.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' OpenAtelierClient' })
      })
    })
    t.after(() => page.close())
    const result = await page.evaluate(() => {
      const field = document.createElement('textarea')
      document.body.append(field)
      field.focus()
      // Like the terminal, a focused control can consume events before they bubble to the window.
      field.addEventListener('keydown', event => event.stopPropagation())
      const before = JSON.stringify(window.shell.layout)
      return ['KeyT', 'KeyN', 'KeyW'].map((code) => {
        const cancelled = !field.dispatchEvent(new KeyboardEvent('keydown', { code, metaKey: true, bubbles: true, cancelable: true }))
        const toasts = document.querySelectorAll('.oa-toast').length
        const unchanged = before === JSON.stringify(window.shell.layout)
        return { code, cancelled, toasts, focused: document.activeElement === field, unchanged }
      })
    })
    for (const { code, ...state } of result) {
      const toasts = client && code === 'KeyW' ? 1 : 0
      assert.deepEqual(state, { cancelled: client, toasts, focused: true, unchanged: true }, code)
    }
    assert.deepEqual(await page.locator('.oa-toast').allTextContents(), client ? ['关页签按 ⇧⌘W'] : [])
    assert.deepEqual(errors, [])
  })
}
