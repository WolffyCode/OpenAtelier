import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { recordings } from '../recordings.ts'

function count(image: PNG, color: string, x: number, y: number, width: number, height: number) {
  const rgb = Number.parseInt(color, 16)
  let total = 0
  for (let row = y; row < y + height; row++) {
    for (let col = x; col < x + width; col++) {
      if (image.data.readUIntBE((row * image.width + col) * 4, 3) === rgb) total++
    }
  }
  return total
}

// Red ranges from zero on the background to 131 on a fully covered foreground pixel.
function ink(image: PNG, row: number, col: number, cells: number) {
  let coverage = 0
  let strokes = 0
  for (let y = 4 + row * 34; y < 4 + (row + 1) * 34; y++) {
    for (let x = 10 + col * 14; x < 10 + (col + cells) * 14; x++) {
      const alpha = image.data[(y * image.width + x) * 4]! / 0x83
      coverage += alpha
      if (alpha > 0.5) strokes++
    }
  }
  return { coverage: Math.round(coverage), strokes }
}

for (const gpu of [true, false]) {
  const renderer = gpu ? 'webgl' : 'dom'
  test(`${renderer}: outline cursor before the first focus`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const focused = await page.evaluate(async (gpu) => {
      const input = document.createElement('input')
      input.style.position = 'absolute'
      document.body.append(input)
      input.focus()
      let changes = 0
      input.onblur = () => changes++
      const view = window.screenView = new window.TerminalScreen(document.body, { gpu, onText() {}, onSize() {} })
      await view.screen(123, 36, 'ab\r\n')
      return [document.activeElement === input, changes]
    }, gpu)
    assert.deepEqual(focused, [true, 0])
    const image = PNG.sync.read(await page.screenshot())
    const outline = count(image, '839496', 10, 38, 14, 34)
    console.log(renderer, 'outline', outline)
    assert.ok(outline > 0)
    assert.equal(count(image, '002b36', 13, 41, 8, 28), 224)
    await page.evaluate(() => window.screenView.output('\x1b[?25l'))
    const hidden = PNG.sync.read(await page.screenshot())
    assert.equal(count(hidden, '002b36', 10, 38, 14, 34), 476)
  })

  test(`${renderer}: cell metrics, ANSI, bold, selection, cursor and queries`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const details = await page.evaluate(async (gpu) => {
      const replies: string[] = []
      const sizes: number[][] = []
      const view = window.screenView = new window.TerminalScreen(document.body, {
        gpu, onText: text => replies.push(text), onSize: (cols, rows) => sizes.push([cols, rows]),
      })
      await view.screen(123, 36, '')
      view.terminal.focus()
      const queries = ['[c', '[>c', '[6n', '[?6n', '[5n', '[?2026$p', '[4$p', 'P$qm\x1b\\', ']11;?\x07',
        ']10;?\x07', ']12;?\x07', ']4;1;?\x07', '[>q', '[?u', '[18t']
      const strip = Array.from({ length: 16 }, (_, i) => `\x1b[${i < 8 ? 30 + i : 82 + i}m████`).join('')
      const sample = 'Claude Code 终端测试'
      await view.output(queries.map(query => '\x1b' + query).join('') + strip + '\r\n\x1b[1m' + strip +
        '\r\n\x1b[0m████\r\nWORD    W\r\n' + sample + '\r\n\x1b[1m' + sample + '\x1b[0m\x1b[4;9H')
      view.terminal.select(0, 3, 4)
      await window.nextFrame()
      await window.nextFrame()
      const grid = document.querySelector('.xterm-screen')!.getBoundingClientRect()
      return { replies, sizes, grid: [grid.x, grid.y, grid.width, grid.height],
        gpu: !!document.querySelector('canvas'), blink: view.terminal.options.cursorBlink }
    }, gpu)
    assert.equal(details.gpu, gpu)
    assert.deepEqual(details.replies, [])
    assert.deepEqual(details.sizes, [[123, 36]])
    assert.deepEqual(details.grid, [5, 2, 861, 612])
    assert.equal(details.blink, false)
    const image = PNG.sync.read(await capture(page, 'colors-' + renderer))
    const colors = '073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 335e69 cb4b16 586e75 657b83 839496 6c71c4 93a1a1 fdf6e3'.split(' ')
    const pixels = (color: string, col: number, row: number, cells: number) =>
      count(image, color, 10 + 14 * col, 4 + 34 * row, 14 * cells, 34)
    for (const row of [0, 1]) {
      const samples = colors.map((color, i) => pixels(color, i * 4, row, 4))
      assert.ok(samples.every(n => n > 0), renderer + ' ANSI pixel counts: ' + samples.join(', '))
    }
    for (const [col, length] of [[0, 11], [12, 8]] as const) {
      const regular = ink(image, 4, col, length)
      const bold = ink(image, 5, col, length)
      console.log(renderer, col === 0 ? 'Latin' : 'Chinese', { regular, bold })
      assert.ok(regular.coverage > 0 && bold.coverage >= regular.coverage * 1.3)
      assert.ok(bold.strokes >= regular.strokes * 1.3)
    }
    assert.equal(count(image, '002b36', 0, 0, 1742, 4), 1742 * 4)
    assert.ok(pixels('839496', 0, 2, 4) > 0)
    for (const color of ['073642', '93a1a1']) assert.ok(pixels(color, 0, 3, 4) > 0, 'selection ' + color)
    for (const color of ['839496', '073642']) assert.ok(pixels(color, 8, 3, 1) > 0, 'cursor ' + color)
    await page.evaluate(async () => { window.screenView.terminal.blur(); await window.nextFrame(); await window.nextFrame() })
    const blurred = PNG.sync.read(await page.screenshot())
    assert.ok(count(blurred, '002b36', 122, 106, 14, 34) > 0)
    assert.ok(count(blurred, '839496', 122, 106, 14, 2) > 0)
  })
}

test('WebGL unavailable: show the same text and colors without extra controls', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const warnings: string[] = []
  page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
  const result = await page.evaluate(async () => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = new Proxy(getContext, {
      apply(target, receiver, args) { return args[0] === 'webgl2' ? null : Reflect.apply(target, receiver, args) },
    })
    const view = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    await view.output('\x1b[31mFALLBACK\x1b[0m')
    const text = document.querySelector('.xterm-rows span')!
    return [text.textContent, getComputedStyle(text).color, document.querySelectorAll('button,canvas').length]
  })
  assert.deepEqual(result, ['FALLBACK', 'rgb(220, 50, 47)', 0])
  assert.ok(warnings.some(message => message.includes('WebGL')))
})

for (const [name, recording] of Object.entries(recordings)) {
  test(`real output: ${name}`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const result = await page.evaluate(async ({ cols, rows, raw }) => {
      const sent: string[] = []
      const view = new window.TerminalScreen(document.body, { gpu: true, onText: text => sent.push(text), onSize() {} })
      view.terminal.focus()
      await view.output('obsolete content')
      await view.screen(cols, rows, raw)
      const buffer = view.terminal.buffer.active
      const lines = Array.from({ length: rows }, (_, i) => buffer.getLine(buffer.viewportY + i)!.translateToString(true))
      return { lines, sent, family: view.terminal.options.fontFamily, size: view.terminal.options.fontSize }
    }, recording)
    const image = PNG.sync.read(await capture(page, name))
    const markers: Record<string, [number, string]> = { shell: [14, '刚登录的会话有效'], dev: [6, '127.0.0.1:8787'],
      ask: [28, 'Do you want to proceed?'], work: [10, 'SESSION_TTL'], done: [5, 'SESSION_TTL'] }
    const [row, marker] = markers[name]!
    // DECSET 1004 requests a focus notification, not a device query.
    assert.deepEqual(result.sent, ['ask', 'work', 'done'].includes(name) ? ['\x1b[I'] : [])
    assert.ok(result.lines[row]?.includes(marker))
    assert.ok(!result.lines.join('').includes('obsolete content'))
    assert.ok(result.family?.startsWith('"Monaco"'))
    assert.equal(result.size, 12)
    assert.deepEqual([image.width, image.height], [1742, 1232])
    assert.ok(count(image, '002b36', 0, 0, image.width, image.height) > image.width * image.height / 2)
    assert.ok(count(image, '839496', 0, 0, image.width, image.height) > 0)
  })
}

test('four terminals at 57% keep the terminal background on all edges', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 1008, height: 720 })
  const scenes = [recordings.done, recordings.ask, recordings.dev, recordings.shell]
  await page.evaluate(async (scenes) => {
    document.body.style.backgroundColor = '#21252b'
    await Promise.all(scenes.map(async ({ cols, rows, raw }, i) => {
      const host = document.createElement('div')
      host.style.cssText = `position:absolute;left:${i % 2 * 504 + 4}px;top:${Math.floor(i / 2) * 360 + 4}px;width:871px;height:616px;transform:scale(.57);transform-origin:top left`
      document.body.append(host)
      const view = new window.TerminalScreen(host, { gpu: true, onText() {}, onSize() {} })
      await view.screen(cols, rows, raw)
    }))
    await window.nextFrame()
  }, scenes)
  const image = PNG.sync.read(await capture(page, 'four-57'))
  for (let i = 0; i < scenes.length; i++) {
    const x = i % 2 * 1008 + 8
    const y = Math.floor(i / 2) * 720 + 8
    assert.ok(count(image, '839496', x, y, 992, 702) > 0)
    for (const edge of [x + 1, x + 991]) assert.equal(count(image, '002b36', edge, y + 1, 1, 700), 700)
    for (const edge of [y + 1, y + 700]) assert.equal(count(image, '002b36', x + 1, edge, 990, 1), 990)
  }
})

test('50 MiB in one write, measured through the final rendered frame', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const view = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    await view.screen(123, 36, '')
    const size = 50 * 1024 * 1024
    const row = '\x1b[32mserver\x1b[0m src/session.ts \x1b[1mfunction\x1b[0m handle(request) { return next(request) } // 中文注释\r\n'
    const lineSize = new TextEncoder().encode(row).length
    const end = '\r\nEND'
    const data = row.repeat(Math.floor((size - end.length) / lineSize)) + '.'.repeat((size - end.length) % lineSize) + end
    const bytes = new TextEncoder().encode(data).length
    let frames = 0
    let worst = 0
    let paints = 0
    view.terminal.onRender(() => { paints++ })
    // End fixture allocation and initial layout before the first write.
    await window.nextFrame()
    const start = await window.nextFrame()
    let previous = start
    let finished = false
    const write = view.output(data).then(() => { finished = true })
    do {
      const now = await window.nextFrame()
      worst = Math.max(worst, now - previous)
      previous = now
      frames++
    } while (!finished)
    await write
    const buffer = view.terminal.buffer.active
    return { bytes, frames, paints, worst, ms: previous - start, history: buffer.baseY,
      last: buffer.getLine(buffer.length - 1)!.translateToString(true) }
  })
  console.log('bulk', result)
  assert.equal(result.bytes, 50 * 1024 * 1024)
  assert.equal(result.last, 'END')
  assert.equal(result.history, 10000)
  assert.ok(result.paints > 1)
  assert.ok(result.worst <= 50)
})

test('a lost GPU leaves the same screen and an active DOM renderer', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    const view = window.screenView = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    await view.output('before ')
    const canvas = document.querySelector<HTMLCanvasElement>('.xterm-screen > canvas:not([class])')!
    canvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!.loseContext()
  })
  await page.locator('.xterm-rows').waitFor()
  const row = await page.evaluate(async () => {
    await window.screenView.output('\x1b[38;2;128;129;130mafter')
    const line = document.querySelector('.xterm-rows > div')!
    return [line.textContent?.trimEnd(), getComputedStyle(line.querySelector('span[style]')!).color]
  })
  assert.deepEqual(row, ['before after', 'rgb(128, 129, 130)'])
})

test('an 80 by 24 surface reports its initial size and batches ordered writes before acknowledging', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 570, height: 412 })
  const result = await page.evaluate(async () => {
    const sizes: number[][] = []
    const view = new window.TerminalScreen(document.body, { gpu: false, onText() {}, onSize: (cols, rows) => sizes.push([cols, rows]) })
    let paints = 0
    const acknowledged: number[] = []
    view.terminal.onRender(() => paints++)
    const writes = Array.from('hello world!', letter => view.output(letter).then(() => acknowledged.push(paints)))
    await Promise.all(writes)
    const text = document.querySelector('.xterm-rows > div')!.textContent?.trimEnd()
    view.dispose()
    return { sizes, paints, acknowledged, text, sheets: document.adoptedStyleSheets.length, children: document.body.childElementCount }
  })
  assert.deepEqual(result.sizes, [[80, 24]])
  assert.equal(result.text, 'hello world!')
  assert.ok(result.acknowledged.every(n => n > 0))
  assert.ok(result.paints < result.acknowledged.length)
  assert.equal(result.children, 0)
  assert.equal(result.sheets, 0)
})

test('changing the font remeasures leading and reports the new grid', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const sizes = await page.evaluate(async () => {
    const reported: number[][] = []
    const view = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize: (cols, rows) => reported.push([cols, rows]) })
    await view.screen(123, 36, '')
    view.setFont('Menlo', 14)
    await window.nextFrame()
    const grid = document.querySelector('.xterm-screen')!.getBoundingClientRect()
    const { cols, rows } = view.terminal
    return { reported, cell: [grid.width / cols, grid.height / rows] }
  })
  assert.deepEqual(sizes.cell, [8, 17])
  assert.deepEqual(sizes.reported, [[123, 36], [107, 36]])
})

test('only host sizes reflow output and apply in stream order', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const sizes: number[][] = []
    const view = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize: (cols, rows) => sizes.push([cols, rows]) })
    await view.screen(80, 24, '')
    document.body.style.width = '700px'
    await window.nextFrame()
    await window.nextFrame()
    const terminal = view.terminal
    const before = [terminal.cols, terminal.rows]
    const first = view.output('A'.repeat(81))
    const size = view.size(98, 36)
    const next = view.output('B')
    await Promise.all([first, size, next])
    const buffer = terminal.buffer.active
    return { sizes, before, after: [terminal.cols, terminal.rows], row: buffer.cursorY, col: buffer.cursorX,
      text: buffer.getLine(buffer.cursorY)?.translateToString(true) }
  })
  assert.deepEqual(result.sizes, [[123, 36], [98, 36]])
  assert.deepEqual(result.before, [80, 24])
  assert.deepEqual(result.after, [98, 36])
  assert.deepEqual([result.row, result.col, result.text], [1, 2, 'AB'])
})

for (const gpu of [true, false]) {
  test(`${gpu ? 'webgl' : 'dom'}: font metrics agree with every rendered row`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const results = await page.evaluate(async (gpu) => {
      let cols = 0
      let rows = 0
      const view = new window.TerminalScreen(document.body, {
        gpu, onText() {}, onSize: (width, height) => { cols = width; rows = height },
      })
      const grid = view.element.querySelector('.xterm-screen')!
      const results = []
      for (const family of ['Monaco', 'Menlo', 'Courier', 'Courier New']) {
        const sizes = family === 'Monaco' ? Array.from({ length: 25 }, (_, i) => i + 8) : [10, 11, 12, 13, 14, 16, 18, 20]
        for (const size of sizes) {
          view.setFont(family, size)
          await view.size(cols, rows)
          await window.nextFrame()
          const rect = grid.getBoundingClientRect()
          results.push({ family, size, cols, rows, width: rect.width / cols, height: rect.height / rows })
        }
      }
      return results
    }, gpu)
    assert.equal(results.length, 49)
    for (const { family, size, cols, rows, width, height } of results) {
      const label = family + ' ' + size
      assert.equal(Math.round(height), height, label)
      assert.deepEqual([cols, rows], [Math.floor(861 / width), Math.floor(612 / height)], label)
    }
  })
}
