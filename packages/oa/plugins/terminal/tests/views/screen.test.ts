import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { count } from '../pixels.ts'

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
      view.terminal.select(0, 3, 6)
      await window.nextFrame()
      await window.nextFrame()
      const style = getComputedStyle(view.element)
      const padding = [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
      const grid = document.querySelector('.xterm-screen')!.getBoundingClientRect()
      return { replies, sizes, padding, grid: [grid.x, grid.y, grid.width, grid.height],
        gpu: !!document.querySelector('canvas'), blink: view.terminal.options.cursorBlink }
    }, gpu)
    assert.equal(details.gpu, gpu)
    assert.deepEqual(details.replies, [])
    assert.deepEqual(details.sizes, [[123, 36]])
    assert.deepEqual(details.grid, [5, 2, 861, 612])
    assert.deepEqual(details.padding, ['2px', '5px', '2px', '5px'])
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
    assert.equal(pixels('073642', 4, 3, 2), 2 * 14 * 34)
    assert.ok(pixels('93a1a1', 0, 3, 4) > 0)
    assert.ok(pixels('839496', 8, 3, 1) > 14 * 34 / 2)
    assert.ok(pixels('073642', 8, 3, 1) > 0)
    await page.evaluate(async () => { window.screenView.terminal.blur(); await window.nextFrame(); await window.nextFrame() })
    const blurred = PNG.sync.read(await page.screenshot())
    assert.ok(count(blurred, '002b36', 122, 106, 14, 34) > 0)
    assert.ok(count(blurred, '839496', 122, 106, 14, 2) > 0)
  })
}

test('an 80 by 24 surface reports its initial size and batches ordered writes in one processing queue', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 570, height: 412 })
  const result = await page.evaluate(async () => {
    const sizes: number[][] = []
    const view = new window.TerminalScreen(document.body, { gpu: false, onText() {}, onSize: (cols, rows) => sizes.push([cols, rows]) })
    let paints = 0
    const processed: boolean[] = []
    view.terminal.onRender(() => paints++)
    const writes = Array.from('hello world!', letter => view.output(letter).then(ok => processed.push(ok)))
    await Promise.all(writes)
    const text = document.querySelector('.xterm-rows > div')!.textContent?.trimEnd()
    view.dispose()
    return { sizes, paints, processed, text, sheets: document.adoptedStyleSheets.length, children: document.body.childElementCount }
  })
  assert.deepEqual(result.sizes, [[80, 24]])
  assert.equal(result.text, 'hello world!')
  assert.deepEqual(result.processed, Array.from('hello world!', () => true))
  assert.ok(result.paints < result.processed.length)
  assert.equal(result.children, 0)
  assert.equal(result.sheets, 0)
})

test('a multi-slice output keeps the writer active until the last slice, then applies the next size', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const view = new window.TerminalScreen(document.body, { gpu: false, onText() {}, onSize() {} })
    await view.screen(80, 24, '')
    const terminal = view.terminal
    const write = terminal.write.bind(terminal)
    const writes: number[] = []
    const continued: boolean[] = []
    let inCallback = false
    terminal.write = (text, done) => {
      writes.push(text.length)
      continued.push(inCallback)
      write(text, () => {
        inCallback = true
        done?.()
        inCallback = false
      })
    }
    const data = 'a'.repeat(2 * 65536) + 'Z'
    const output = view.output(data)
    const size = view.size(100, 30)
    await size
    const buffer = terminal.buffer.active
    const last = buffer.getLine(buffer.baseY + buffer.cursorY)!.translateToString(true)
    return { writes, continued, last: last.endsWith('Z'), cols: terminal.cols, processed: await output }
  })
  assert.deepEqual(result, { writes: [65536, 65536, 1], continued: [false, true, true], last: true, cols: 100, processed: true })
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

for (const gpu of [true, false]) {
  test(`${gpu ? 'webgl' : 'dom'}: mixed color requests keep settings, suppress replies and allow typing`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    await page.evaluate(async (gpu) => {
      const sent: string[] = []
      const view = new window.TerminalScreen(document.body, { gpu, onText: text => sent.push(text), onSize() {} })
      Object.assign(window, { sent })
      view.terminal.focus()
      await view.output('\x1b]4;1;#01fe02;2;?;3;#1234ff\x07\x1b[31m████\x1b[33m████\x1b[0m')
      await view.output('\x1b]10;#fe0102;?;#aabbcc\x07████')
    }, gpu)
    const image = PNG.sync.read(await page.screenshot())
    for (const [i, color] of ['01fe02', '1234ff', 'fe0102'].entries()) {
      assert.ok(count(image, color, 10 + i * 56, 4, 56, 34) > 500, color)
    }
    assert.ok(count(image, 'aabbcc', 178, 4, 14, 34) > 250)
    await page.keyboard.press('x')
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'sent')), ['x'])
  })

  test(`${gpu ? 'webgl' : 'dom'}: flow control advances across synchronized output`, async (t) => {
    const page = await openPage()
    t.after(() => page.close())
    const held = await page.evaluate(async (gpu) => {
      const view = window.screenView = new window.TerminalScreen(document.body, { gpu, onSize() {}, onText() {} })
      await view.output('S')
      await window.nextFrame()
      let paints = 0
      view.terminal.onRender(() => paints++)
      const processed = await view.output('\x1b[?2026hHELD')
      return [processed, paints, view.terminal.buffer.active.getLine(0)?.translateToString(true)]
    }, gpu)
    assert.deepEqual(held, [true, 0, 'SHELD'])
    const before = PNG.sync.read(await page.screenshot())
    assert.equal(count(before, '002b36', 38, 4, 42, 34), 42 * 34)
    assert.ok(await page.evaluate(() => window.screenView.output('\x1b[?2026l')))
    const after = PNG.sync.read(await page.screenshot())
    assert.ok(count(after, '839496', 38, 4, 42, 34) > 0)
    assert.ok(await page.evaluate(() => window.screenView.output('\x1b[0m')))
  })
}

test('non-integral surface preserves all four margins and remaining space', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 877, height: 632 })
  const info = await page.evaluate(async () => {
    let measured: number[] = []
    const view = new window.TerminalScreen(document.body, {
      gpu: true, onSize: (cols, rows) => { measured = [cols, rows] }, onText() {},
    })
    await view.size(measured[0]!, measured[1]!)
    const rect = view.element.querySelector('.xterm-screen')!.getBoundingClientRect()
    return [...measured, rect.x, rect.y, innerWidth - rect.right, innerHeight - rect.bottom]
  })
  assert.deepEqual(info, [123, 36, 5, 2, 11, 18])
})
