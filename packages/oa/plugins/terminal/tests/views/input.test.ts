import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright-core'
import { capture, openPage } from '../browser.ts'
import { recordings } from '../recordings.ts'

async function setup(t: TestContext, text = '', cols = 123) {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 10 + cols * 7, height: 616 })
  await page.evaluate(async ({ text, cols }) => {
    window.mountInput()
    await window.screenView.screen(cols, 36, text)
  }, { text, cols })
  return page
}

const messages = (page: Page) => page.evaluate(() => window.inputLog.sent)

test('old mouse bytes retain every octet and share keyboard order, SGR remains text', async (t) => {
  const page = await setup(t, '\x1b[?1000h', 223)
  const expected = []
  for (const col of [95, 96, 100, 200, 223]) {
    await page.keyboard.press('a')
    expected.push({ type: 'text', text: 'a' })
    await page.mouse.click(5 + (col - 0.5) * 7, 44)
    for (const button of [32, 35]) expected.push({ type: 'bytes', bytes: [27, 91, 77, button, 32 + col, 35] })
  }
  await page.evaluate(() => window.screenView.output('\x1b[?1006h'))
  await page.mouse.click(5 + 99.5 * 7, 44)
  expected.push({ type: 'text', text: '\x1b[<0;100;3M' }, { type: 'text', text: '\x1b[<0;100;3m' })
  const events = await messages(page)
  const raw = await page.evaluate(() => window.inputLog.raw)
  const received = events.map(event => event.type === 'text' ? event : { type: 'bytes', bytes: [...Buffer.from(event.bytes, 'latin1')] })
  assert.deepEqual(received, expected)
  assert.deepEqual(events.flatMap(event => event.type === 'bytes' ? [event.bytes] : []), raw)
})

test('IME preedit, commit and blur deliver only the text Chromium commits', async (t) => {
  const page = await setup(t)
  const session = await page.context().newCDPSession(page)
  const compose = (text: string) => session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await compose('ni')
  await compose('nihao')
  assert.deepEqual(await messages(page), [])
  await capture(page, 'pinyin')
  const preedit = page.locator('.composition-view.active')
  const sample = () => preedit.evaluate((node) => {
    const style = getComputedStyle(node)
    return [style.backgroundColor, style.color, style.textDecorationLine]
  })
  assert.deepEqual(await sample(), ['rgb(0, 43, 54)', 'rgb(131, 148, 150)', 'underline'])
  await page.evaluate(() => {
    window.screenView.setTheme({ ...window.screenView.terminal.options.theme, background: '#112233', foreground: '#ffeedd' })
  })
  assert.deepEqual(await sample(), ['rgb(17, 34, 51)', 'rgb(255, 238, 221)', 'underline'])
  await session.send('Input.insertText', { text: '你好' })
  await page.waitForFunction(() => window.inputLog.sent.length > 0)
  assert.deepEqual(await messages(page), [{ type: 'text', text: '你好' }])
  await page.evaluate(() => {
    const input = document.body.appendChild(document.createElement('input'))
    input.id = 'other'
    window.screenView.terminal.textarea!.addEventListener('compositionend', (event) => { input.dataset.committed = event.data })
  })
  await compose('zhong')
  await page.locator('#other').click()
  await page.evaluate(() => window.nextFrame())
  const committed = await page.getAttribute('#other', 'data-committed')
  assert.equal(committed, 'zhong')
  assert.deepEqual(await messages(page), ['你好', 'zhong'].map(text => ({ type: 'text', text })))
})

test('Shift+Enter is distinct from Return; Ctrl, Option and canvas keys stay independent', async (t) => {
  const page = await setup(t)
  for (const key of ['Shift+Enter', 'Enter', 'Control+c', 'Control+a', 'Alt+b', 'Alt+f', 'Meta+k', 'Meta+f']) {
    await page.keyboard.press(key)
  }
  const result = await page.evaluate(() => {
    const textarea = window.screenView.terminal.textarea!
    const keys = ['KeyD', 'KeyT', 'KeyR', 'KeyW', 'KeyF', 'KeyK', 'KeyC', 'KeyV', 'Equal', 'Minus', 'Digit0', 'Enter']
    const before = window.inputLog.sent.length
    let bubbled = 0
    document.addEventListener('keydown', (event) => { if (!event.defaultPrevented) bubbled++ })
    for (const code of keys) {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, metaKey: true, shiftKey: true, bubbles: true, cancelable: true }))
    }
    return { ...window.inputLog, before, bubbled }
  })
  assert.deepEqual(result.sent, ['\n', '\r', '\x03', '\x01', '\x1bb', '\x1bf'].map(text => ({ type: 'text', text })))
  assert.deepEqual([result.before, result.bubbled, result.clear, result.find, result.overrides.length], [6, 12, 1, 1, 0])
})

test('copy on selection and explicit copy preserve Unicode text, paste arrives as one item', async (t) => {
  const page = await setup(t, 'abc 中文 xyz')
  await page.mouse.move(6, 10)
  await page.mouse.down()
  await page.mouse.move(6 + 12 * 7, 10, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.press('Meta+c')
  const copied = await page.evaluate(() => window.inputLog.copied)
  assert.deepEqual(copied, ['abc 中文 xyz', 'abc 中文 xyz'])
  await page.evaluate(() => {
    const other = document.body.appendChild(document.createElement('textarea'))
    other.id = 'other'
    other.focus()
  })
  await page.keyboard.insertText(copied[0]!)
  assert.equal(await page.inputValue('#other'), 'abc 中文 xyz')
  await page.evaluate(() => {
    window.screenView.terminal.focus()
    const commandV = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', metaKey: true, bubbles: true, cancelable: true })
    if (!window.screenView.terminal.textarea!.dispatchEvent(commandV)) throw new Error('Native paste blocked')
  })
  await paste(page, copied[0]!)
  assert.deepEqual(await messages(page), [{ type: 'text', text: 'abc 中文 xyz' }])
})

async function paste(page: Page, text: string) {
  await page.evaluate((text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    window.screenView.terminal.textarea!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
}

test('paste confirms unbracketed newlines, supports cancel and rejects oversized UTF-8 atomically', async (t) => {
  const page = await setup(t)
  await paste(page, 'first\nsecond')
  assert.deepEqual(await messages(page), [])
  await page.evaluate(() => { window.inputLog.accept = true })
  await paste(page, 'first\r\nsecond')
  await page.evaluate(() => window.screenView.output('\x1b[?2004h'))
  await paste(page, '甲\n乙')
  await paste(page, '汉'.repeat(Math.ceil(8388608 / 3)))
  const log = await page.evaluate(() => window.inputLog)
  assert.deepEqual(log.sent, ['first\rsecond', '\x1b[200~甲\r乙\x1b[201~'].map(text => ({ type: 'text', text })))
  assert.equal(log.prompts, 2)
  assert.deepEqual(log.alerts, ['内容太大，没有粘贴'])
})

test('only a Command-click opens a web link', async (t) => {
  const page = await setup(t, 'https://example.org/docs')
  await page.mouse.move(45, 10)
  await page.waitForSelector('.xterm-cursor-pointer')
  await page.mouse.click(45, 10)
  assert.deepEqual(await page.evaluate(() => window.inputLog.opened), [])
  await page.keyboard.down('Meta')
  await page.mouse.click(45, 10)
  await page.keyboard.up('Meta')
  assert.deepEqual(await page.evaluate(() => window.inputLog.opened), ['https://example.org/docs'])
})

test('font size 8 to 32 and back, boundaries and reset only affect the focused terminal', async (t) => {
  const page = await setup(t, recordings.dev.raw)
  await page.evaluate(() => {
    const other = document.body.appendChild(document.createElement('div'))
    other.id = 'other'
    const neighbor = new window.TerminalScreen(other, { gpu: false, onText() {}, onSize() {} })
    Object.defineProperty(other, 'view', { value: neighbor })
  })
  const check = async (key: string, expected: number) => {
    await page.keyboard.press('Meta+' + key)
    const result = await page.evaluate(async () => {
      const [cols, rows] = window.inputLog.sizes.at(-1)!
      const view = window.screenView
      await view.size(cols!, rows!)
      await window.nextFrame()
      const rect = view.element.querySelector('.xterm-screen')!.getBoundingClientRect()
      const other = document.querySelector('#other') as HTMLElement & { view: typeof view }
      return { size: view.terminal.options.fontSize, neighbor: other.view.terminal.options.fontSize, cols, rows,
        fits: [Math.floor(861 / (rect.width / cols!)), Math.floor(612 / (rect.height / rows!))] }
    })
    assert.equal(result.size, expected)
    assert.equal(result.neighbor, 12)
    assert.deepEqual(result.fits, [result.cols, result.rows], `font size ${expected}`)
  }
  for (let n = 11; n >= 8; n--) await check('Minus', n)
  await check('Minus', 8)
  for (let n = 9; n <= 32; n++) await check('Equal', n)
  await check('Equal', 32)
  await capture(page, 'font-32')
  for (let n = 31; n >= 8; n--) await check('Minus', n)
  await capture(page, 'font-8')
  await check('Digit0', 12)
  await capture(page, 'font-reset')
  assert.equal(await page.evaluate(() => window.inputLog.overrides.at(-1)), null)
})

for (const leaving of ['hidden tab', 'detached tab', 'other application', 'resume composition', 'cancel']) {
  test('IME: ' + leaving, async (t) => {
    const page = await setup(t)
    const session = await page.context().newCDPSession(page)
    const compose = (text: string) => session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    await compose('pin')
    assert.deepEqual(await messages(page), [])
    if (leaving === 'hidden tab') {
      await page.evaluate(() => { window.screenView.element.hidden = true })
    } else if (leaving === 'detached tab') {
      await page.evaluate(() => window.unmountInput())
    } else if (leaving === 'other application') {
      await page.evaluate(() => {
        window.screenView.terminal.textarea!.dispatchEvent(new FocusEvent('blur'))
        window.dispatchEvent(new FocusEvent('blur'))
        window.dispatchEvent(new FocusEvent('focus'))
      })
    } else if (leaving === 'resume composition') {
      await page.evaluate(() => {
        window.dispatchEvent(new FocusEvent('blur'))
        window.dispatchEvent(new FocusEvent('focus'))
      })
      await session.send('Input.insertText', { text: '拼' })
    } else {
      await compose('')
      await page.evaluate(() => window.screenView.terminal.blur())
    }
    await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
    const expected = leaving === 'resume composition' ? '拼' : 'pin'
    assert.deepEqual(await messages(page), leaving === 'cancel' ? [] : [{ type: 'text', text: expected }])
  })
}


test('strip C0, DEL and C1 controls in both paste modes without stripping tabs or line breaks', async (t) => {
  const page = await setup(t)
  const text = 'A\t中\x00\x03\x07\x1b[201~\nB\rC\x7f\x9b201~\x9f'
  const clean = 'A\t中[201~\rB\rC201~'
  await page.evaluate(() => { window.inputLog.accept = true })
  await paste(page, text)
  await page.evaluate(() => window.screenView.output('\x1b[?2004h'))
  await paste(page, text)
  await paste(page, '\x03\x1b\x9b')
  assert.deepEqual(await messages(page), [clean, '\x1b[200~' + clean + '\x1b[201~'].map(text => ({ type: 'text', text })))
  assert.equal(await page.evaluate(() => window.inputLog.prompts), 1)
})

test('only mouse selection copies automatically; explicit copy still works', async (t) => {
  const page = await setup(t, 'hello world')
  await page.evaluate(() => window.screenView.terminal.select(0, 0, 5))
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), [])
  await page.keyboard.press('Meta+c')
  await page.evaluate(() => { window.inputLog.copyOnSelect = false })
  await page.mouse.dblclick(60, 10)
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['hello'])
  await page.evaluate(() => { window.inputLog.copyOnSelect = true })
  await page.mouse.dblclick(10, 10)
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['hello', 'hello'])
})

test('clipboard failures report Chinese messages without raw exception text', async (t) => {
  const page = await setup(t, 'hello world')
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('permission denied') }
    window.screenView.terminal.select(0, 0, 5)
    window.screenView.terminal.paste = () => { throw new Error('paste failed') }
  })
  await page.keyboard.press('Meta+c')
  await paste(page, 'abc')
  assert.deepEqual(await page.evaluate(() => window.inputLog.alerts), ['没有复制成功', '没有粘贴成功'])
})
