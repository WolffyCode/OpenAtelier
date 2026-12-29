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
    for (const [row, col, color] of [[2, 43, 'cb4b16'], [3, 12, 'ffff00'], [14, 10, 'ffff00']] as const) {
      const x = 10 + 14 * col
      const y = 4 + 34 * row
      assert.ok(count(image, color, x, y, 56, 34) > 1100, color + ' at ' + row)
      assert.ok(count(image, '000000', x, y, 56, 34) > 25)
    }
    await page.keyboard.press('Enter')
    assert.equal(await label.textContent(), '第 2 处，共 3 处')
    await page.keyboard.press('Shift+Enter')
    assert.equal(await label.textContent(), '第 1 处，共 3 处')
    await page.getByRole('button', { name: '上一个' }).click()
    assert.equal(await label.textContent(), '第 3 处，共 3 处')
    await page.getByRole('button', { name: '下一个' }).click()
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
  })
}

test('ten thousand rows: count all matches and keep active location while output scrolls', async (t) => {
  const data = Array.from({ length: 10000 }, (_, i) => `entry ${i} 测试`).join('\r\n')
  const page = await openSearch(t, true, data)
  const result = await page.evaluate(async () => {
    const input = document.querySelector<HTMLInputElement>('[role=search] input')!
    const started = performance.now()
    input.value = 'entry'
    input.dispatchEvent(new Event('input'))
    await window.nextFrame()
    const terminal = window.screenView.terminal
    return { ms: performance.now() - started, label: document.querySelector('output')!.textContent, viewport: terminal.buffer.active.viewportY }
  })
  console.log('10000 matches', result)
  assert.ok(result.ms < 200)
  assert.equal(result.label, '第 1 处，共 10000 处')
  await page.keyboard.press('Enter')
  const position = () => page.evaluate(() => {
    const terminal = window.screenView.terminal
    return [terminal.getSelectionPosition()?.start.y, terminal.buffer.active.viewportY, terminal.getSelection()]
  })
  const before = await position()
  assert.deepEqual(before, [1, 0, 'entry'])
  for (let i = 1; i <= 5; i++) {
    await page.evaluate(async () => {
      await window.screenView.output('\r\nentry next')
      await window.nextFrame()
    })
    assert.equal(await page.locator('[role=search] output').textContent(), `第 2 处，共 ${10000 + i} 处`)
    assert.deepEqual(await position(), before)
  }
})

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
      for (const [col, color] of [[offset, 'cb4b16'], [offset + 7, 'ffff00']] as const) {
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
