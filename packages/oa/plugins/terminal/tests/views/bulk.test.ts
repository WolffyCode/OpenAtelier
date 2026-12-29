import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { openPage } from '../browser.ts'
import { count } from '../pixels.ts'

test('50 MiB: verify every xterm write, retained line and final visible frame', async (t) => {
  const page = await openPage()
  t.after(() => page.close())
  const result = await page.evaluate(async () => {
    const view = new window.TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    await view.screen(123, 36, '')
    const terminal = view.terminal
    const size = 50 * 1024 * 1024
    const row = ' \x1b[32mserver\x1b[0m src/session.ts \x1b[1mfunction\x1b[0m handle(request) { return next(request) } // 中文注释\r\n'
    const lineSize = 6 + new TextEncoder().encode(row).length
    const end = '\r\nEND'
    const lineCount = Math.floor((size - end.length) / lineSize)
    const numbered = (i: number) => String(i).padStart(6, '0') + row
    const data = Array.from({ length: lineCount }, (_, i) => numbered(i)).join('') + '.'.repeat((size - end.length) % lineSize) + end
    const bytes = new TextEncoder().encode(data).length
    let received = 0
    let mismatch: number | undefined
    const write = terminal.write.bind(terminal)
    terminal.write = (chunk, callback) => {
      if (typeof chunk !== 'string' || !data.startsWith(chunk, received)) mismatch ??= received
      received += chunk.length
      write(chunk, callback)
    }
    const buffer = terminal.buffer.active
    const last = () => buffer.getLine(buffer.length - 1)!.translateToString(true)
    let frames = 0
    let worst = 0
    let paints = 0
    let renderGap = 0
    let tail = 0
    // Finish building the fixture before starting both frame clocks.
    await window.nextFrame()
    const start = await window.nextFrame()
    let previousFrame = start
    let previousPaint = performance.now()
    terminal.onRender(({ end }) => {
      const now = performance.now()
      renderGap = Math.max(renderGap, now - previousPaint)
      previousPaint = now
      paints++
      if (!tail && end === terminal.rows - 1 && last() === 'END') tail = now - start
    })
    let processed: boolean | undefined
    const output = view.output(data).then((ok) => { processed = ok })
    do {
      const now = await window.nextFrame()
      worst = Math.max(worst, now - previousFrame)
      previousFrame = now
      frames++
    } while (processed === undefined)
    await output
    worst = Math.max(worst, await window.nextFrame() - previousFrame)
    const first = lineCount + 2 - buffer.length
    for (let i = 0; i < buffer.baseY; i++) {
      const expected = numbered(first + i).replace(/\x1b\[\d+m/g, '').trimEnd()
      if (buffer.getLine(i)!.translateToString(true) !== expected) throw new Error('History mismatch at ' + i)
    }
    return { bytes, received, mismatch, expected: data.length, processed, frames, paints, worst, renderGap, tail,
      history: buffer.baseY, first, last: last(), webgl: !!view.element.querySelector('.xterm-screen > canvas:not([class])') }
  })
  console.log(result)
  assert.equal(result.webgl, true)
  assert.equal(result.mismatch, undefined)
  assert.equal(result.received, result.expected)
  assert.equal(result.bytes, 50 * 1024 * 1024)
  assert.equal(result.processed, true)
  assert.equal(result.last, 'END')
  assert.equal(result.history, 10000)
  assert.ok(result.tail > 0 && result.paints > 1)
  assert.ok(result.worst <= 50)
  const image = PNG.sync.read(await page.screenshot())
  assert.ok(count(image, '839496', 10, 1194, 42, 34) > 20)
})
