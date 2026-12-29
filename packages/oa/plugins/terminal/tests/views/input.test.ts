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
    document.addEventListener('compositionend', (event) => { input.dataset.committed = event.data }, { capture: true })
  })
  await compose('zhong')
  await page.locator('#other').click()
  await page.evaluate(() => window.nextFrame())
  const committed = await page.getAttribute('#other', 'data-committed')
  assert.equal(committed, 'zhong')
  assert.deepEqual(await messages(page), ['你好', 'zhong'].map(text => ({ type: 'text', text })))
})

test('Shift+Enter, Return, Ctrl and terminal commands are distinct', async (t) => {
  const page = await setup(t)
  for (const key of ['Shift+Enter', 'Enter', 'Control+c', 'Control+a', 'Meta+k', 'Meta+f']) await page.keyboard.press(key)
  const result = await page.evaluate(() => window.inputLog)
  assert.deepEqual(result.sent, ['\n', '\r', '\x03', '\x01'].map(text => ({ type: 'text', text })))
  assert.deepEqual([result.clear, result.find], [1, 1])
})

test('real canvas shortcuts reach the document uncancelled, including Option and arrows', async (t) => {
  const page = await setup(t)
  const keys = ['KeyD', 'KeyT', 'KeyR', 'KeyW', 'KeyF', 'KeyK', 'KeyC', 'KeyV', 'Equal', 'Minus', 'Digit0', 'Enter',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Tab', 'Escape', 'Space']
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { seen })
    document.addEventListener('keydown', (event) => {
      if (event.isTrusted && event.metaKey && event.shiftKey && !event.defaultPrevented && !event.code.match(/Shift|Meta|Alt/)) {
        seen.push((event.altKey ? 'Alt+' : '') + event.code)
      }
    })
  })
  for (const code of [...keys, 'Alt+KeyW', 'Alt+KeyT']) {
    await page.evaluate(() => window.screenView.terminal.focus())
    await page.keyboard.press('Meta+Shift+' + code)
  }
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'seen')), [...keys, 'Alt+KeyW', 'Alt+KeyT'])
  const result = await page.evaluate(() => window.inputLog)
  assert.deepEqual(result.sent, [])
  assert.deepEqual(result.delegated, [])
  assert.deepEqual([result.clear, result.find, result.overrides.length, result.copied.length], [0, 0, 0, 0])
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

for (const leaving of ['hidden tab', 'detached tab', 'cancel']) {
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
    } else {
      await compose('')
      await page.evaluate(() => window.screenView.terminal.blur())
    }
    await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
    assert.deepEqual(await messages(page), leaving === 'cancel' ? [] : [{ type: 'text', text: 'pin' }])
  })
}


test('strip C0, DEL and C1 controls in both paste modes without stripping tabs or line breaks', async (t) => {
  const page = await setup(t)
  const text = '👩🏽‍💻e\u0301A\t中\x00\x03\x07\x1b[201~\nB\rC\x7f\x9b201~\x9f'
  const clean = '👩🏽‍💻e\u0301A\t中[201~\rB\rC201~'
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

for (const mode of ['1000', '1002', '1003', '1000;1006']) {
  test(`mode ${mode}: a click reports the mouse without copying a search result`, async (t) => {
    const page = await setup(t, `hello world\x1b[?${mode}h`)
    await page.keyboard.press('Meta+f')
    await page.locator('[role=search] input').fill('hello')
    assert.equal(await page.evaluate(() => window.screenView.terminal.getSelection()), 'hello')
    await page.mouse.click(125, 10)
    const log = await page.evaluate(() => window.inputLog)
    assert.deepEqual(log.copied, [])
    if (mode.includes('1006')) {
      assert.deepEqual(log.sent, ['\x1b[<0;18;1M', '\x1b[<0;18;1m'].map(text => ({ type: 'text', text })))
    } else {
      assert.deepEqual(log.sent.slice(-2), ['\x1b[M 2!', '\x1b[M#2!'].map(bytes => ({ type: 'bytes', bytes })))
    }
  })
}

test('program selection during a press does not copy; double and triple clicks select word and line', async (t) => {
  const page = await setup(t, 'hello world')
  await page.mouse.move(125, 10)
  await page.mouse.down()
  await page.evaluate(() => window.screenView.terminal.select(0, 0, 5))
  await page.mouse.up()
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), [])
  await page.mouse.dblclick(60, 10)
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['world'])
  await page.mouse.down({ clickCount: 3 })
  await page.mouse.up({ clickCount: 3 })
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['world', 'hello world'])
})

test('pending paste cannot send before approval, after cancellation or after disposal', async (t) => {
  const page = await setup(t)
  await page.evaluate(() => { window.inputLog.defer = true })
  await paste(page, 'a\nb')
  assert.deepEqual(await messages(page), [])
  await page.evaluate(() => window.pendingPaste!(false))
  assert.deepEqual(await messages(page), [])
  await paste(page, 'c\nd')
  // Detach just the input binding so the channel can still expose a late write.
  await page.evaluate(() => { window.detachInput(); window.pendingPaste!(true) })
  assert.deepEqual(await messages(page), [])
})

test('exactly eight MiB is accepted, one byte extra is rejected', async (t) => {
  const page = await setup(t)
  const max = 'x'.repeat(8 * 1024 * 1024)
  await paste(page, max)
  await paste(page, max + 'x')
  const sizes = await page.evaluate(() => window.inputLog.sent.map(item => item.type === 'text' ? item.text.length : 0))
  assert.deepEqual(sizes, [max.length])
  assert.deepEqual(await page.evaluate(() => window.inputLog.alerts), ['内容太大，没有粘贴'])
})

test('Option sends the native symbol on either side, including composed accents', async (t) => {
  const page = await setup(t)
  const session = await page.context().newCDPSession(page)
  for (const side of ['AltLeft', 'AltRight']) {
    await page.keyboard.down(side)
    const key = { modifiers: 1, code: 'KeyB', key: '∫', windowsVirtualKeyCode: 66 }
    await session.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, text: '∫', unmodifiedText: 'b' })
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
    await page.keyboard.up(side)
  }
  const expected = ['∫', '∫']
  for (const [code, accent, text] of [['KeyE', '´', 'é'], ['KeyN', '˜', 'ñ']] as const) {
    const key = { code, windowsVirtualKeyCode: 229 }
    await session.send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown', key: 'Dead', modifiers: 1 })
    await session.send('Input.imeSetComposition', { text: accent, selectionStart: 1, selectionEnd: 1 })
    await session.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp', key: 'Dead', modifiers: 1 })
    assert.deepEqual(await messages(page), expected.map(text => ({ type: 'text', text })))
    const letter = code.slice(-1).toLowerCase()
    await session.send('Input.dispatchKeyEvent', { ...key, type: 'rawKeyDown', key: letter })
    await session.send('Input.insertText', { text })
    await session.send('Input.dispatchKeyEvent', { ...key, type: 'keyUp', key: letter })
    expected.push(text)
    await page.waitForFunction(length => window.inputLog.sent.length >= length, expected.length, { timeout: 1500 })
  }
  await page.keyboard.press('b')
  assert.deepEqual(await messages(page), [...expected, 'b'].map(text => ({ type: 'text', text })))
})

test('Option navigation and function keys use iTerm2 modifiers', async (t) => {
  const page = await setup(t)
  const expected: string[] = []
  for (const [key, text] of Object.entries({ Backspace: '\x7f', Enter: '\r', Escape: '\x1b', Tab: '\t', 'Control+Backspace': '\x1b[3;7~' })) {
    await page.keyboard.press('Alt+' + key)
    expected.push(text)
  }
  const keys = ['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'Delete', 'PageUp', 'PageDown',
    'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']
  const templates = ['1;A', '1;B', '1;C', '1;D', '1;H', '1;F', '3;~', '5;~', '6;~', '1;P', '1;Q', '1;R', '1;S',
    '15;~', '17;~', '18;~', '19;~', '20;~', '21;~', '23;~', '24;~']
  for (const [prefix, mod] of [['Alt+', 9], ['Alt+Shift+', 10], ['Alt+Control+', 13], ['Alt+Shift+Control+', 14]] as const) {
    for (const [i, key] of keys.entries()) {
      await page.keyboard.press(prefix + key)
      expected.push('\x1b[' + templates[i]!.replace(';', ';' + mod))
    }
  }
  assert.deepEqual(await messages(page), expected.map(text => ({ type: 'text', text })))
})

async function period(page: Page, follow: 'enter' | 'dot' | 'unmount' | 'native' | 'search') {
  const session = await page.context().newCDPSession(page)
  const key = { key: 'Process', code: 'Period', windowsVirtualKeyCode: 229 }
  await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  // Exercise insertText arriving after xterm's keydown task has already inspected the textarea.
  if (follow !== 'native') await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 20)))
  const text = follow === 'dot' ? '.' : '。'
  const next = follow === 'enter'
    ? { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }
    : { key: '.', code: 'Period', windowsVirtualKeyCode: 190, text: '.' }
  const events = [session.send('Input.insertText', { text }), session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })]
  if (follow === 'enter' || follow === 'dot') {
    events.push(session.send('Input.dispatchKeyEvent', { type: 'keyDown', ...next }),
      session.send('Input.dispatchKeyEvent', { ...next, type: 'keyUp', text: undefined }))
  }
  await Promise.all(events)
  await session.detach()
  await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
}

for (const next of ['enter', 'dot', 'unmount', 'native'] as const) {
  test('IME 229 punctuation before ' + next, async (t) => {
    const page = await setup(t)
    const expected = next === 'dot' ? ['.', '.'] : next === 'enter' ? ['。', '\r'] : ['。']
    for (let repeat = 0; repeat < 12; repeat++) {
      if (next === 'unmount') await page.evaluate(() => {
        if (!window.screenView.element.isConnected) window.mountInput()
        document.addEventListener('input', () => queueMicrotask(() => window.unmountInput()), { once: true, capture: true })
      })
      await period(page, next)
      const got = await page.evaluate(() => window.inputLog.sent.splice(0))
      assert.deepEqual(got, expected.map(text => ({ type: 'text', text })))
    }
  })
}

test('search input keeps native paste and punctuation away from the terminal', async (t) => {
  const page = await setup(t, '\x1b[?2004h')
  await page.keyboard.press('Meta+f')
  const input = page.locator('[role=search] input')
  const accepted = await input.evaluate((field) => {
    const data = new DataTransfer()
    data.setData('text/plain', '查找\n文字')
    return field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  assert.ok(accepted)
  // Synthetic paste events do not perform the browser's default insertion.
  await page.keyboard.insertText('查找\n文字')
  await period(page, 'search')
  assert.equal(await input.inputValue(), '查找 文字。')
  assert.deepEqual(await messages(page), [])
  assert.equal(await page.evaluate(() => window.inputLog.prompts), 0)
})

for (const committed of [true, false]) {
  test(`window focus round trip with ${committed ? 'committed' : 'pending'} composition`, async (t) => {
    const page = await setup(t)
    const session = await page.context().newCDPSession(page)
    await page.evaluate(() => {
      const events: string[] = []
      Object.assign(window, { events })
      document.addEventListener('compositionend', event => events.push('end:' + event.data), { capture: true })
      window.addEventListener('blur', () => events.push('away'))
      window.addEventListener('focus', () => events.push('back'))
    })
    await session.send('Input.imeSetComposition', { text: 'pin', selectionStart: 3, selectionEnd: 3 })
    if (committed) await session.send('Input.insertText', { text: '拼' })
    // A headless browser cannot switch macOS applications. Reproduce the focus events with the same active element.
    await page.evaluate(() => {
      const textarea = window.screenView.terminal.textarea!
      textarea.dispatchEvent(new FocusEvent('blur'))
      window.dispatchEvent(new FocusEvent('blur'))
      window.dispatchEvent(new FocusEvent('focus'))
      textarea.dispatchEvent(new FocusEvent('focus'))
    })
    if (!committed) await session.send('Input.insertText', { text: '拼' })
    await page.evaluate(() => window.nextFrame())
    await page.keyboard.press('a')
    await page.evaluate(() => window.nextFrame())
    const expected = committed ? ['end:拼', 'away', 'back'] : ['away', 'back', 'end:拼']
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'events')), expected)
    assert.deepEqual(await messages(page), [{ type: 'text', text: '拼' }, { type: 'text', text: 'a' }])
  })
}

async function drag(page: Page, x: number, y: number) {
  await page.mouse.move(6, 10)
  await page.mouse.down()
  await page.mouse.move(x, y, { steps: 4 })
  await page.mouse.up()
}

for (const scenario of ['word', 'two lines', 'unmount']) {
  test('context menu selection is never submitted on blur: ' + scenario, async (t) => {
    const page = await setup(t, 'hello world\r\nsecond line')
    if (scenario === 'word') await page.mouse.dblclick(15, 10)
    else await drag(page, 48, 28)
    await page.mouse.click(15, 10, { button: 'right' })
    const text = await page.evaluate(() => window.screenView.terminal.textarea!.value)
    assert.equal(text, scenario === 'word' ? 'hello' : 'hello world\nsecond')
    if (scenario === 'unmount') await page.evaluate(() => window.unmountInput())
    else await page.evaluate(() => document.body.appendChild(document.createElement('input')).focus())
    await page.evaluate(() => window.nextFrame())
    assert.deepEqual(await messages(page), [])
    assert.equal(await page.evaluate(() => window.screenView.terminal.textarea?.value ?? ''), '')
  })
}

test('repeated drag of the same search selection copies on each gesture', async (t) => {
  const page = await setup(t, 'hello world')
  await page.keyboard.press('Meta+f')
  await page.locator('[role=search] input').fill('hello')
  for (let i = 0; i < 3; i++) await drag(page, 41, 10)
  assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['hello', 'hello', 'hello'])
})

for (const mode of [1000, 1002, 1003]) {
  test('mouse reporting keeps drags unless Option forces selection: ' + mode, async (t) => {
    const page = await setup(t, `hello world\x1b[?${mode}h`)
    await page.evaluate(() => window.screenView.terminal.select(0, 0, 5))
    await drag(page, 41, 10)
    assert.deepEqual(await page.evaluate(() => window.inputLog.copied), [])
    assert.ok((await messages(page)).length >= 2)
    await page.keyboard.down('Alt')
    await page.mouse.move(48, 10)
    await page.mouse.down()
    await page.mouse.move(83, 10, { steps: 4 })
    await page.mouse.up()
    await page.keyboard.up('Alt')
    assert.deepEqual(await page.evaluate(() => window.inputLog.copied), ['world'])
  })
}
