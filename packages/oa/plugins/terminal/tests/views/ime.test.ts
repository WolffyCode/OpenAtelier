import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CDPSession, Page } from 'playwright-core'
import { openPage } from '../browser.ts'

function actions(session: CDPSession) {
  const compose = (text: string) => session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const commit = (code: string, text: string) => {
    const key = { key: 'Process', code, windowsVirtualKeyCode: 229 }
    return [session.send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown' }),
      session.send('Input.insertText', { text }), session.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' })]
  }
  const type = (key: string, code: string, windowsVirtualKeyCode: number, text: string) => [
    session.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, text }),
    session.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode }),
  ]
  return { compose, commit, type }
}

async function blockMainThread(page: Page) {
  const started = page.waitForEvent('console', message => message.text() === 'blocking')
  const done = page.evaluate(() => {
    const start = performance.now()
    console.log('blocking')
    while (performance.now() - start < 200) { /* queue input behind rendering work */ }
  })
  await started
  return { done }
}

const cases = {
  punctuation: ['拼', '。'], consecutive: ['拼', '音'], return: ['拼', 'a', '\r'], blur: ['pin'], accent: ['é'],
}

for (const queued of [false, true]) {
  for (const [scenario, expected] of Object.entries(cases)) {
    test(`ordered composition: ${scenario}, queued=${queued}`, async (t) => {
      const page = await openPage()
      t.after(() => page.close())
      await page.evaluate(() => {
        window.mountInput()
        const textarea = window.screenView.terminal.textarea!
        const reached: string[] = []
        Object.assign(window, { reached })
        textarea.addEventListener('compositionend', () => reached.push('compositionend'))
        textarea.addEventListener('input', (event) => {
          if ((event as InputEvent).inputType === 'insertText') reached.push('insertText')
        })
        const other = document.body.appendChild(document.createElement('input'))
        other.style.cssText = 'position:absolute;top:300px;left:0;z-index:20'
      })
      const session = await page.context().newCDPSession(page)
      const { compose, commit, type } = actions(session)
      if (scenario !== 'accent') await compose('pin')
      const block = queued ? await blockMainThread(page) : undefined
      // Dispatch every event on the same connection without yielding between the commits.
      const events: Promise<unknown>[] = []
      if (scenario === 'accent') {
        const key = { modifiers: 1, key: 'Dead', code: 'KeyE', windowsVirtualKeyCode: 229 }
        events.push(session.send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown' }), compose('´'),
          session.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp' }), ...commit('KeyE', 'é'))
      } else if (scenario === 'blur') {
        const click = { x: 20, y: 309, button: 'left' as const, clickCount: 1 }
        events.push(session.send('Input.dispatchMouseEvent', { ...click, type: 'mousePressed' }),
          session.send('Input.dispatchMouseEvent', { ...click, type: 'mouseReleased' }))
      } else {
        events.push(...commit('Space', '拼'))
        if (scenario === 'punctuation') events.push(...commit('Period', '。'))
        if (scenario === 'consecutive') events.push(compose('yin'), ...commit('Space', '音'))
        if (scenario === 'return') events.push(...type('a', 'KeyA', 65, 'a'), ...type('Enter', 'Enter', 13, '\r'))
      }
      await Promise.all([...events, block?.done])
      await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
      const actual = await page.evaluate(() => window.inputLog.sent)
      assert.deepEqual(actual, expected.map(text => ({ type: 'text', text })))
      assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'reached')), [])
      assert.equal(await page.locator('.composition-view.active').count(), 0)
    })
  }
}
