import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { recordings } from '../recordings.ts'
import { count } from '../pixels.ts'

async function openSearch(t: TestContext, gpu: boolean, data: string) {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 880, height: 618 })
  await page.evaluate(async ({ data, gpu }) => {
    window.mountInput(gpu)
    await window.screenView.screen(123, 36, data)
  }, { data, gpu })
  await page.keyboard.press('Meta+f')
  await page.locator('[role=search] input').waitFor({ state: 'visible' })
  return page
}

for (const gpu of [true, false]) {
  test(`${gpu ? 'webgl' : 'dom'}: shell search colors, geometry, navigation and dismissal`, async (t) => {
    const page = await openSearch(t, gpu, recordings.shell.raw)
    const input = page.locator('[role=search] input')
    const label = page.locator('[role=search] output')
    assert.equal(await input.evaluate(node => document.activeElement === node), true)
    await input.fill('会话')
    assert.equal(await label.textContent(), '第 1 处，共 3 处')
    assert.deepEqual(await page.locator('[role=search]').boundingBox(), { x: 479, y: 8, width: 391, height: 34 })
    const image = PNG.sync.read(await capture(page, gpu ? 'search-webgl' : 'search-dom'))
    assert.ok(count(image, '0d3640', 1040, 18, 300, 64) > 15000)
    assert.ok(count(image, '274b53', 980, 16, 700, 2) > 1200)
    for (const [row, col, color] of [[2, 43, 'ffff00'], [3, 12, 'ffff00'], [14, 10, 'cb4b16']] as const) {
      const x = 10 + 14 * col
      const y = 4 + 34 * row
      assert.ok(count(image, color, x, y, 56, 34) > 1100, color + ' at ' + row)
      assert.ok(count(image, '000000', x, y, 56, 34) > 25)
    }
    await page.keyboard.press('Enter')
    assert.equal(await label.textContent(), '第 2 处，共 3 处')
    await page.keyboard.press('Shift+Enter')
    assert.equal(await label.textContent(), '第 1 处，共 3 处')
    await page.getByRole('button', { name: '下一个' }).click()
    assert.equal(await label.textContent(), '第 3 处，共 3 处')
    await page.getByRole('button', { name: '上一个' }).click()
    assert.equal(await label.textContent(), '第 1 处，共 3 处')
    await input.fill('no such text')
    assert.equal(await label.textContent(), '共 0 处')
    await input.fill('会话')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('[role=search]').count(), 0)
    assert.ok(await page.evaluate(() => document.activeElement === window.screenView.terminal.textarea))
    assert.deepEqual(await page.evaluate(() => window.inputLog.copied), [])
    assert.equal(await page.evaluate(() => window.screenView.terminal.markers.length), 0)
    await page.keyboard.press('Meta+f')
    await page.getByRole('button', { name: '关闭搜索' }).click()
    assert.equal(await page.locator('[role=search]').count(), 0)
    assert.ok(await page.evaluate(() => document.activeElement === window.screenView.terminal.textarea))
    await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
    const restored = PNG.sync.read(await page.screenshot())
    assert.ok(count(restored, '859900', 150, 480, 56, 34) > 0)
    assert.equal(count(restored, 'cb4b16', 150, 480, 56, 34), 0)
  })
}

test('xterm 6.0.0 DOM color writer signature is pinned and installed on the class once', async (t) => {
  const { createRequire } = await import('node:module')
  const pkg = createRequire(import.meta.url)('@xterm/xterm/package.json')
  assert.equal(pkg.version, '6.0.0')
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(() => {
    const bare = new window.RawTerminal()
    bare.open(document.body.appendChild(document.createElement('div')))
    function factory(terminal: unknown) {
      type Factory = { _addStyle(node: HTMLElement, style: string): void }
      return (terminal as { _core: { _renderService: { _renderer: { value: { _rowFactory: Factory } } } } })
        ._core._renderService._renderer.value._rowFactory
    }
    const prototype = Object.getPrototypeOf(factory(bare)) as ReturnType<typeof factory>
    const original = prototype._addStyle
    const signature = [Object.hasOwn(prototype, '_addStyle'), typeof original, original.length]
    const options = { gpu: false, onText() {}, onSize() {} }
    const first = new window.TerminalScreen(document.body, options)
    const installed = prototype._addStyle
    const second = new window.TerminalScreen(document.body, options)
    return [...signature, installed !== original, installed === prototype._addStyle,
      factory(first.terminal)._addStyle === installed, factory(second.terminal)._addStyle === installed]
  })
  assert.deepEqual(result, [true, 'function', 2, true, true, true, true])
})

for (const mode of ['webgl', 'dom', 'lost']) {
  test(`${mode}: true-color and selected Chinese cells retain their colors and bold weight`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    await page.evaluate(async (mode) => {
      window.mountInput(mode !== 'dom')
      const view = window.screenView
      await view.output('\x1b[38;2;221;104;34m终端测试\r\n\x1b[1m终端测试\r\n\x1b[0m选区')
      if (mode === 'lost') {
        const canvas = document.querySelector<HTMLCanvasElement>('.xterm-screen > canvas:not([class])')!
        canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
      }
    }, mode)
    if (mode === 'lost') await page.locator('.xterm-rows').waitFor({ state: 'attached' })
    await page.evaluate(async () => {
      window.screenView.terminal.select(0, 2, 4)
      await window.nextFrame()
      await window.nextFrame()
    })
    const image = PNG.sync.read(await page.screenshot())
    const regular = count(image, 'dd6822', 10, 4, 112, 34)
    const bold = count(image, 'dd6822', 10, 38, 112, 34)
    const foreground = count(image, '93a1a1', 10, 72, 56, 34)
    const background = count(image, '073642', 10, 72, 56, 34)
    console.log(mode, { regular, bold, foreground, background })
    assert.ok(regular > 0 && bold > regular)
    assert.ok(foreground > 0 && background > 1000)
    await page.evaluate(() => window.screenView.screen(123, 36, '中文AB 中文AB'))
    await page.keyboard.press('Meta+f')
    const input = page.locator('[role=search] input')
    for (const [term, offset, cells] of [['中文', 0, 4], ['AB', 4, 2]] as const) {
      await input.fill(term)
      const shot = PNG.sync.read(await page.screenshot())
      for (const [col, color] of [[offset, 'ffff00'], [offset + 7, 'cb4b16']] as const) {
        const x = 10 + col * 14
        assert.ok(count(shot, color, x, 4, cells * 14, 34) > 250 * cells, term + ' ' + color)
        assert.ok(count(shot, '000000', x, 4, cells * 14, 34) > 20)
      }
      if (term === '中文' && mode !== 'webgl') {
        const advances = await page.locator('.xterm-rows > div:first-child span').evaluateAll(nodes =>
          nodes.filter(n => n.textContent === '中' || n.textContent === '文').map(n => n.getBoundingClientRect().width))
        assert.deepEqual(advances, [14, 14, 14, 14])
      }
    }
  })
}

for (const [line, term, total] of [
  ['entry ', 'entry', 10000],
  ['entry '.repeat(10), 'entry', 100000],
  ['request failed: server returned unexpected response. Retry requested. ', 'e', 160000],
  ['e\u0301 ❤️ ', 'e', 10000],
] as const) {
  test(`dense search ${total} hits in ten thousand lines: ${line}`, { timeout: 10000 }, async (t) => {
    const data = Array.from({ length: 10000 }, (_, i) => line + i + (term === 'entry' ? ' 测试' : '')).join('\r\n')
    const page = await openSearch(t, true, data)
    const timings = []
    for (let i = 0; i < 3; i++) {
      const result = await page.evaluate(async (value) => {
        const input = document.querySelector<HTMLInputElement>('[role=search] input')!
        input.value = ''
        input.dispatchEvent(new Event('input'))
        await window.nextFrame()
        const started = performance.now()
        input.value = value
        input.dispatchEvent(new Event('input'))
        await window.nextFrame()
        return { ms: performance.now() - started, label: document.querySelector('output')!.textContent }
      }, term)
      assert.equal(result.label, `第 1 处，共 ${total} 处`)
      timings.push(result.ms)
    }
    console.log(total, timings)
    assert.ok(timings.every(ms => ms < 200))
    await page.keyboard.press('Shift+Enter')
    assert.equal(await page.locator('output').textContent(), `第 ${total} 处，共 ${total} 处`)
    assert.equal(await page.evaluate(() => window.screenView.terminal.getSelectionPosition()?.start.y), 0)
    await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.screenView.terminal.getSelectionPosition()?.start.y), 9999)
  })
}

for (const gpu of [true, false]) {
  test(`wide wrap, Unicode clusters and smart case, gpu=${gpu}`, { timeout: 10000 }, async (t) => {
    const page = await openSearch(t, gpu, '')
    const samples = [
      ['e\u0301e\u0301', 'e', 'e\u0301', 2, 1, 1], ['ée\u0301', 'é', 'e\u0301', 2, 1, 1], ['éé', 'e\u0301', 'é', 2, 1, 1],
      ['x❤️❤️y', '❤', '❤️', 2, 2, 1], ['❤️❤️', '❤️', '❤️', 2, 1, 1], ['😀😀', '😀', '😀', 2, 1, 1],
      ['👍🏽👍🏽', '👍', '👍🏽', 2, 2, 2], ['👨‍👩‍👧‍👦👨‍👩‍👧‍👦', '👧', '👨‍👩‍👧‍👦', 2, 4, 4],
      ['İABC', 'abc', 'ABC', 1, 1, 3], ['aB ab AB', 'ab', 'AB', 3, 6, 2], ['中Ｂ文', '中Ｂ文', '中Ｂ文', 1, 0, 6],
    ] as const
    for (const [data, term, selected, hits, col, size] of samples) {
      const result = await page.evaluate(async ({ data, term }) => {
        const terminal = window.screenView.terminal
        await window.screenView.screen(123, 36, data)
        const input = document.querySelector<HTMLInputElement>('[role=search] input')!
        input.value = ''
        input.dispatchEvent(new Event('input'))
        input.value = term
        input.dispatchEvent(new Event('input'))
        return [terminal.getSelection(), terminal.getSelectionPosition(), document.querySelector('output')!.textContent]
      }, { data, term })
      assert.deepEqual(result, [selected, { start: { x: col, y: 0 }, end: { x: col + size, y: 0 } }, `第 1 处，共 ${hits} 处`], data)
    }
    const input = page.locator('[role=search] input')
    for (const [cols, text, term, countHits] of [[123, '中文中文', '中文', 2], [12, '中文中文', '中文', 2], [12, '中中中', '中', 3]] as const) {
      await page.evaluate(({ cols, text }) => window.screenView.screen(cols, 36, 'a'.repeat(cols - 1) + text), { cols, text })
      await input.fill('')
      await input.fill(term)
      const image = PNG.sync.read(await page.screenshot())
      for (let i = countHits - 1; i >= 0; i--) {
        const start = i * term.length * 2
        const end = start + term.length * 2
        const selected = await page.evaluate(() => {
          const terminal = window.screenView.terminal
          return [terminal.getSelection(), terminal.getSelectionPosition()]
        })
        assert.deepEqual(selected, [term, { start: { x: start, y: 1 }, end: { x: end, y: 1 } }])
        assert.equal(await page.locator('output').textContent(), `第 ${countHits - i} 处，共 ${countHits} 处`)
        const color = i === countHits - 1 ? 'cb4b16' : 'ffff00'
        assert.ok(count(image, color, 10 + start * 14, 38, (end - start) * 14, 34) > 200 * (end - start))
        await page.keyboard.press('Enter')
      }
    }
    await page.evaluate(() => window.screenView.screen(123, 36, 'ABC\r\nQ\r\nRP'))
    for (const term of ['Abc', 'QRP']) {
      await input.fill(term)
      assert.equal(await page.locator('output').textContent(), '共 0 处')
    }
  })
}

test('a soft wrap crossing the visible bottom is centered, including its continuation', async (t) => {
  const page = await openSearch(t, true, '\r\n'.repeat(35) + 'x'.repeat(122) + 'KLM' + '\r\n'.repeat(60))
  await page.evaluate(() => window.screenView.terminal.scrollToTop())
  await page.locator('[role=search] input').fill('KLM')
  const top = await page.evaluate(() => window.screenView.terminal.buffer.active.viewportY)
  assert.equal(top, 17)
  await page.locator('.xterm-scrollable-element > .scrollbar.visible').waitFor({ state: 'hidden' })
  const image = PNG.sync.read(await page.screenshot())
  // The transient scroll thumb overlays the last column. Check orange coverage under it as well.
  assert.ok(count(image, 'cb4b16', 10 + 122 * 14, 4 + 18 * 34, 14, 34) > 40)
  assert.ok(count(image, 'cb4b16', 10, 4 + 19 * 34, 28, 34) > 400)
  assert.equal(await page.evaluate(() => window.screenView.terminal.getSelection()), 'KLM')
})

for (const start of [65, 32]) {
  test(`start from newest, center only if hidden, retain the match when extending from ${start}`, async (t) => {
    const data = Array.from({ length: 101 }, (_, i) => [15, 42, 83].includes(i) ? 'hit' : 'line').join('\r\n')
    const page = await openSearch(t, true, data)
    const input = page.locator('[role=search] input')
    await page.evaluate(n => window.screenView.terminal.scrollToLine(n), start)
    const position = () => page.evaluate(() => {
      const terminal = window.screenView.terminal
      return [terminal.getSelectionPosition()?.start.y, terminal.buffer.active.viewportY, document.querySelector('output')!.textContent]
    })
    await input.fill('hi')
    assert.deepEqual(await position(), [83, 65, '第 1 处，共 3 处'])
    await page.keyboard.press('Enter')
    assert.deepEqual(await position(), [42, 24, '第 2 处，共 3 处'])
    await page.keyboard.type('t')
    assert.deepEqual(await position(), [42, 24, '第 2 处，共 3 处'])
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.press('Shift+Enter')
    assert.deepEqual(await position(), [15, 0, '第 3 处，共 3 处'])
    await page.keyboard.press('Enter')
    assert.deepEqual(await position(), [83, 65, '第 1 处，共 3 处'])
    await page.evaluate(() => window.screenView.terminal.scrollToLine(40))
    await page.evaluate(async () => { await window.nextFrame(); await window.nextFrame() })
    const image = PNG.sync.read(await page.screenshot())
    assert.ok(count(image, 'ffff00', 10, 72, 42, 34) > 600)
    await page.keyboard.press('Enter')
    assert.deepEqual(await position(), [42, 40, '第 2 处，共 3 处'])
    await page.mouse.click(150, 110)
    await page.keyboard.press('Meta+f')
    assert.deepEqual(await position(), [83, 65, '第 1 处，共 3 处'])
    await page.keyboard.press('Enter')
    await page.evaluate(() => window.screenView.terminal.focus())
    await page.keyboard.press('x')
    await page.keyboard.press('Meta+f')
    assert.deepEqual(await position(), [83, 65, '第 1 处，共 3 处'])
  })
}

test('live results preserve manual selection and follow output only at the bottom', async (t) => {
  const page = await openSearch(t, true, 'hit\r\n' + 'row\r\n'.repeat(80) + 'hit word')
  await page.locator('[role=search] input').fill('hit')
  await page.evaluate(async () => {
    const view = window.screenView
    view.terminal.select(4, 81, 4)
    for (let i = 0; i < 5; i++) await view.output('\r\nhit'.repeat(9))
  })
  await page.getByText('第 46 处，共 47 处', { exact: true }).waitFor({ timeout: 1500 })
  const state = () => page.evaluate(() => [window.screenView.terminal.buffer.active.viewportY, window.screenView.terminal.getSelection()])
  assert.deepEqual(await state(), [91, 'word'])
  await page.evaluate(async () => {
    window.screenView.terminal.scrollToLine(60)
    await window.screenView.output('\r\nhit')
  })
  await page.getByText('第 47 处，共 48 处', { exact: true }).waitFor({ timeout: 1500 })
  assert.deepEqual(await state(), [60, 'word'])
})

test('full history retains its anchor until it is evicted, then Return starts at newest', async (t) => {
  const data = Array.from({ length: 10036 }, (_, i) => [0, 97, 199].includes(i) ? 'hit' : 'line').join('\r\n')
  const page = await openSearch(t, true, data)
  await page.locator('[role=search] input').fill('hit')
  await page.evaluate(() => window.screenView.output('\r\nhit'))
  await page.getByText('第 2 处，共 3 处', { exact: true }).waitFor({ timeout: 1500 })
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.screenView.terminal.getSelectionPosition()?.start.y), 96)
  await page.evaluate(() => window.screenView.output('\r\nline'.repeat(97)))
  await page.getByText('共 2 处', { exact: true }).waitFor({ timeout: 1500 })
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('output').textContent(), '第 1 处，共 2 处')
  assert.equal(await page.evaluate(() => window.screenView.terminal.getSelectionPosition()?.start.y), 9938)
})

test('search input shares terminal commands but owns editing, composition and palette changes', async (t) => {
  const page = await openSearch(t, true, 'ni ni')
  const input = page.locator('[role=search] input')
  await input.fill('ni')
  await page.keyboard.press('Meta+f')
  assert.deepEqual(await input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd]), [0, 2])
  for (const key of ['k', 'Equal', 'Minus', 'Digit0']) await page.keyboard.press('Meta+' + key)
  const log = await page.evaluate(() => window.inputLog)
  assert.deepEqual([log.clear, log.find, log.overrides], [1, 2, [13, 12, null]])
  assert.ok(await input.evaluate(node => ['KeyC', 'KeyV', 'KeyA'].every(code => node.dispatchEvent(new KeyboardEvent('keydown', {
    code, metaKey: true, bubbles: true, cancelable: true,
  })))))
  const session = await page.context().newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
  assert.equal(await page.locator('output').textContent(), '第 1 处，共 2 处')
  await session.send('Input.insertText', { text: '你' })
  assert.deepEqual(await page.evaluate(() => window.inputLog.sent), [])
  await page.evaluate(() => window.screenView.setTheme({
    ...window.solarizedDark, background: '#101010', foreground: '#787878',
    indexed: window.solarizedDark.indexed.with(4, '#99aabb').with(15, '#eeeeee'),
  }))
  await page.keyboard.press('Tab')
  const shot = PNG.sync.read(await page.screenshot())
  assert.equal(count(shot, '1a1a1a', 1100, 24, 200, 42), 8400)
  assert.ok(count(shot, '2f2f2f', 990, 16, 700, 2) > 1200)
  assert.ok(count(shot, '99aabb', 1510, 18, 210, 62) > 130)
})

for (const gpu of [true, false]) {
  test('restart from newest after any sent input, gpu=' + gpu, async (t) => {
    const page = await openSearch(t, gpu, 'hit\r\nhit\r\nhit')
    await page.locator('[role=search] input').fill('hit')
    const keys = { 'Shift+Enter': '\n', 'Alt+ArrowLeft': '\x1b[1;9D', 'Alt+Backspace': '\x7f',
      a: 'a', ArrowUp: '\x1b[A', 'Control+c': '\x03', paste: 'pasted' }
    for (const [key, text] of Object.entries(keys)) {
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('output').textContent(), '第 2 处，共 3 处')
      await page.keyboard.press('Shift+Tab')
      assert.ok(await page.evaluate(() => document.activeElement === window.screenView.terminal.textarea))
      if (key === 'paste') {
        await page.evaluate(() => {
          const data = new DataTransfer()
          data.setData('text/plain', 'pasted')
          window.screenView.terminal.textarea!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
        })
      } else await page.keyboard.press(key)
      assert.deepEqual(await page.evaluate(() => window.inputLog.sent.splice(0)), [{ type: 'text', text }])
      await page.keyboard.press('Meta+f')
      const result = await page.evaluate(() => {
        const terminal = window.screenView.terminal
        return [document.querySelector('output')!.textContent, terminal.getSelectionPosition()?.start.y, terminal.getSelection()]
      })
      assert.deepEqual(result, ['第 1 处，共 3 处', 2, 'hit'], key)
    }
  })
}

for (const gpu of [true, false]) {
  test(`mouse movement and focus reports do not interrupt navigation, gpu=${gpu}`, async (t) => {
    const page = await openSearch(t, gpu, 'hit\r\nhit\r\nhit\x1b[?1004h\x1b[?1003h\x1b[?1006h')
    await page.locator('[role=search] input').fill('hit')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Meta+f')
    for (const [i, index] of [2, 3, 1, 2].entries()) {
      if (i) await page.mouse.move(320 + i * 10, 310)
      await page.keyboard.press('Enter')
      assert.equal(await page.locator('output').textContent(), `第 ${index} 处，共 3 处`)
    }
    const reports = await page.evaluate(() => window.inputLog.sent.flatMap(m => m.type === 'text' ? [m.text] : []))
    assert.ok(reports.includes('\x1b[O') && reports.includes('\x1b[I'))
    assert.ok(reports.some(text => text.startsWith('\x1b[<35;')))
  })
}

test('pinyin updates search only after composition ends, keeping the current match', async (t) => {
  const data = Array.from({ length: 200 }, (_, i) => [20, 70, 120].includes(i) ? '会话' : 'house').join('\r\n')
  const page = await openSearch(t, true, data)
  const session = await page.context().newCDPSession(page)
  const compose = (text: string) => session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  const state = () => page.evaluate(() => {
    const term = window.screenView.terminal
    return [document.querySelector('output')!.textContent, term.buffer.active.viewportY, term.getSelectionPosition()?.start.y]
  })
  const original = await state()
  await compose('hui')
  assert.deepEqual(await state(), original)
  await session.send('Input.insertText', { text: '会' })
  await page.keyboard.press('Enter')
  const before = await state()
  assert.deepEqual(before, ['第 2 处，共 3 处', 52, 70])
  for (const text of ['h', 'hu', 'hua']) {
    await compose(text)
    assert.deepEqual(await state(), before)
  }
  await page.evaluate(() => window.screenView.output('\r\nrow'))
  await page.waitForTimeout(250)
  assert.deepEqual(await state(), before)
  await session.send('Input.insertText', { text: '话' })
  assert.deepEqual(await state(), before)
  assert.equal(await page.evaluate(() => window.screenView.terminal.getSelection()), '会话')
})

test('full scrollback keeps every painted marker attached to its text between rescans', async (t) => {
  const data = Array.from({ length: 10100 }, (_, i) => (i % 7 ? 'row ' : 'needle ') + i).join('\r\n')
  const page = await openSearch(t, true, data)
  await page.locator('[role=search] input').fill('needle')
  const samples = await page.evaluate(async () => {
    const terminal = window.screenView.terminal
    const decorations = Reflect.get(terminal, '_core')._decorationService
    const buffer = terminal.buffer.active
    let checked = 0
    let wrong = 0
    let blank = 0
    for (let i = 0; i < 60; i++) {
      await window.screenView.output('\r\n' + (i % 7 ? 'row ' : 'needle ') + i)
      await window.nextFrame()
      let visible = 0
      for (const { marker } of decorations.decorations) {
        if (marker.isDisposed || marker.line < buffer.viewportY) continue
        visible++
        if (!buffer.getLine(marker.line)?.translateToString(true).startsWith('needle')) wrong++
      }
      if (!visible) blank++
      checked += visible
    }
    return { checked, wrong, blank }
  })
  console.log('60 frames', samples)
  assert.ok(samples.checked >= 60)
  assert.equal(samples.wrong, 0)
  assert.equal(samples.blank, 0)
})
