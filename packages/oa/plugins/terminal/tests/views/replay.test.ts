import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import type { Page } from 'playwright-core'
import { capture, openPage } from '../browser.ts'
import { count } from '../pixels.ts'
import { recordings } from '../recordings.ts'

// Landmarks use zero-based text rows. Only the terminal viewport is under test, not the tab or search UI.
const landmarks = {
  ask: [28, 'Do you want to proceed?', 35, 'tab to amend'],
  work: [10, 'SESSION_TTL', 35, 'accept edits'],
  done: [5, 'SESSION_TTL', 35, 'accept edits'],
  shell: [14, '刚登录的会话有效', 26, 'exampleuser001'],
  dev: [6, '127.0.0.1:8787', 7, ''],
} as const

async function failWebGL(page: Page) {
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, receiver, args) { return args[0] === 'webgl2' ? null : Reflect.apply(target, receiver, args) },
    })
  })
}

for (const gpu of [true, false]) {
  const renderer = gpu ? 'webgl' : 'dom'
  for (const name of Object.keys(recordings) as (keyof typeof recordings)[]) {
    test(`${renderer} real output: ${name}`, async (t) => {
      const page = await openPage()
      t.after(() => page.close())
      const result = await page.evaluate(async ({ gpu, recording }) => {
        const sent: string[] = []
        const view = new window.TerminalScreen(document.body, { gpu, onText: text => sent.push(text), onSize() {} })
        view.terminal.focus()
        await view.output('obsolete content')
        await view.screen(recording.cols, recording.rows, recording.raw)
        const buffer = view.terminal.buffer.active
        const lines = Array.from({ length: recording.rows }, (_, i) => buffer.getLine(buffer.viewportY + i)!.translateToString(true))
        return { lines, sent, family: view.terminal.options.fontFamily, size: view.terminal.options.fontSize,
          webgl: !!view.element.querySelector('.xterm-screen > canvas:not([class])') }
      }, { gpu, recording: recordings[name] })
      assert.equal(result.webgl, gpu)
      const image = PNG.sync.read(gpu ? await capture(page, name) : await page.screenshot())
      const [row, marker, bottom, last] = landmarks[name]
      assert.deepEqual(result.sent, ['ask', 'work', 'done'].includes(name) ? ['\x1b[I'] : [])
      assert.ok(result.lines[row]?.includes(marker))
      assert.ok(result.lines[bottom]?.includes(last))
      assert.ok(!result.lines.join('').includes('obsolete content'))
      assert.ok(result.family?.startsWith('"Monaco"'))
      assert.equal(result.size, 12)
      assert.deepEqual([image.width, image.height], [1742, 1232])
      for (const [line, text] of result.lines.entries()) {
        if (!text.trim()) continue
        const area = 123 * 14 * 34
        assert.ok(count(image, '002b36', 10, 4 + 34 * line, 123 * 14, 34) < area - 60, `missing row ${line}`)
      }
      const keyColor = name === 'shell' ? '859900' : '839496'
      assert.ok(count(image, keyColor, 10, 4 + 34 * row, 800, 34) > 0, 'marker ink')
      if (last) assert.ok(count(image, '002b36', 10, 4 + 34 * bottom, 310, 34) < 310 * 34 - 200, 'bottom ink')
      else assert.ok(count(image, '839496', 10, 4 + 34 * bottom, 14, 34) > 250, 'dev cursor')
    })
  }
}

for (const renderer of ['webgl', 'dom', 'fallback']) {
  test(`${renderer}: four terminals at 57% with no black seams`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    await page.setViewportSize({ width: 1280, height: 860 })
    if (renderer === 'fallback') await failWebGL(page)
    const scenes = [recordings.done, recordings.ask, recordings.dev, recordings.shell]
    const grids = await page.evaluate(async ({ scenes, gpu }) => {
      document.body.style.backgroundColor = '#21252b'
      return Promise.all(scenes.map(async ({ cols, rows, raw }, i) => {
        const host = document.createElement('div')
        host.style.cssText = `position:absolute;left:${i % 2 * 520 + 14}px;top:${Math.floor(i / 2) * 386 + 68}px;` +
          'width:880px;height:617px;transform:scale(.57);transform-origin:top left'
        document.body.append(host)
        const view = new window.TerminalScreen(host, { gpu, onText() {}, onSize() {} })
        if (!i) view.terminal.focus()
        // Restore at the recording's dimensions before shrinking the viewport around its cursor.
        await view.screen(cols, rows, raw)
        await view.size(cols, 20)
        await window.nextFrame()
        const buffer = view.terminal.buffer.active
        const approval = i === 1 ? [15, 18, 19].map(row => buffer.getLine(buffer.viewportY + row)!.translateToString(true)) : []
        return { approval, first: buffer.getLine(buffer.viewportY)!.translateToString(true), cursor: [buffer.cursorX, buffer.cursorY],
          webgl: !!host.querySelector('.xterm-screen > canvas:not([class])'), scroll: buffer.viewportY }
      }))
    }, { scenes, gpu: renderer !== 'dom' })
    const image = PNG.sync.read(renderer === 'webgl' ? await capture(page, 'four-57') : await page.screenshot())
    // Recordings can differ in example names, paths and the command suffix. The prompt, command and option must be visible.
    const prompts = [
      [15, 'npm test 2>&1', 310, 750], [18, 'Do you want to proceed?', 225, 500], [19, '1. Yes', 76, 120],
    ] as const
    for (const [i, [row, text, width, minimum]] of prompts.entries()) {
      assert.ok(grids[1]!.approval[i]!.includes(text))
      const top = 136 + Math.round((2 + row * 17) * 1.14) + 1
      const ink = width * 17 - count(image, '002b36', 1075, top, width, 17)
      console.log(renderer, text, ink)
      assert.ok(ink >= minimum, text + ' is not visible')
    }
    const first = ['4  export function', '1  /**', '', 'package.json']
    const cursors = [[2, 19], [1, 19], [0, 7], [79, 19]]
    for (const [i, grid] of grids.entries()) {
      assert.equal(grid.webgl, renderer === 'webgl')
      assert.ok(grid.first.trimStart().startsWith(first[i]!))
      assert.deepEqual(grid.cursor, cursors[i])
      assert.equal(grid.scroll, i === 3 ? 7 : 0)
      const x = i % 2 * 1040 + 28
      const y = Math.floor(i / 2) * 772 + 136
      assert.equal(count(image, '000000', x, y, 1003, 703), 0, `black seam in ${i}`)
      assert.equal(count(image, '002b36', x + 1, y + 400, 1001, 300), 1001 * 300)
      const inkY = y + (i === 2 ? 22 : 3)
      assert.ok(count(image, '002b36', x + 6, inkY, 600, 17) < 600 * 17 - 100)
      const tailY = y + Math.round((2 + grid.cursor[1]! * 17) * 1.14)
      assert.ok(count(image, '002b36', x + 5, tailY, 100, 19) < 100 * 19 - 10)
    }
  })
}

for (const loss of [false, true]) {
  test(`DOM recovery after GPU ${loss ? 'loss' : 'initialization failure'} is visible and interactive`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const warnings: string[] = []
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
    if (!loss) await failWebGL(page)
    await page.evaluate(async () => {
      const typed: string[] = []
      Object.assign(window, { typed })
      const view = window.screenView = new window.TerminalScreen(document.body, { gpu: true, onText: x => typed.push(x), onSize() {} })
      view.terminal.focus()
      await view.output('\x1b[31mBEFORE\x1b[0m')
    })
    const before = PNG.sync.read(await page.screenshot())
    assert.ok(count(before, 'dc322f', 10, 4, 84, 34) > 20)
    if (loss) await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.xterm-screen > canvas:not([class])')!
      canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
    })
    await page.locator('.xterm-rows').waitFor({ state: 'attached' })
    await page.evaluate(() => window.screenView.output('\x1b[38;2;128;129;130mAFTER\x1b[0m'))
    const after = PNG.sync.read(await page.screenshot())
    assert.ok(count(after, 'dc322f', 10, 4, 84, 34) > 20)
    assert.ok(count(after, '808182', 94, 4, 70, 34) > 20)
    assert.ok(count(after, '839496', 164, 4, 14, 34) > 250)
    assert.equal(await page.locator('button,.xterm-screen > canvas').count(), 0)
    await page.keyboard.press('x')
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'typed')), ['x'])
    assert.ok(warnings.some(message => message.includes('WebGL')))
  })
}
