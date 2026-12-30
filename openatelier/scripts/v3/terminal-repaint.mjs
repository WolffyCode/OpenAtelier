/** Run node --test after building. TERMINAL_REPLAY may point to a private JSON array
 * of { name, before, update, key, cut } recordings at 123x36. No recording data is logged.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Shadow } from '../../../packages/oa/backend-core/terminal/lib/host/screen.js'
import { solarizedDark } from '../../../packages/oa/contracts/backend/lib/index.js'
import { browserPages } from '../../../packages/oa/frontend/browser-test/lib/index.js'

const base = new URL('../../../packages/oa/plugins/terminal/', import.meta.url)
const require = createRequire(new URL('package.json', base))
const { PNG } = require('pngjs')
const { buildSync } = require('esbuild')
const open = browserPages(['--enable-gpu', '--use-gl=angle', '--use-angle=metal'])
const fixture = name => JSON.parse(readFileSync(new URL('tests/fixtures/' + name + '.json', base))).raw
const rows = 36
const height = 17
const width = 871

function solid(color, span = 120) {
  return Array.from({ length: rows }, (_, i) =>
    '\x1b[' + (i + 1) + ';1H\x1b[' + color + 'm' + ' '.repeat(span) + '\x1b[0m').join('')
}

// Erasing a line paints its entire background with just three bytes. A tiny
// first read can repaint many rows, even immediately after a keystroke.
function compact(cut, gap) {
  const count = cut === 63 ? 10 : 18
  const erase = n => '\x1b[41m' + '\x1b[K\n'.repeat(n - 1) + '\x1b[K\x1b[0m'
  const first = cut === 63 ? erase(count).replace('[41m', '[48;2;230;30;30m') : erase(count)
  const top = ('\x1b[H' + first).padEnd(cut, '\0')
  assert.equal(Buffer.byteLength(top), cut)
  const bottom = '\x1b[' + (count + 1) + ';1H' + erase(rows - count)
  return { name: 'compact ' + cut + ' bytes, gap ' + gap + ' ms', before: '\x1b[?25l' + solid(44),
    update: top + bottom, key: 'j', cut, gap }
}

function recordings() {
  const blue = '\x1b[?25l' + solid(44)
  const red = solid(41)
  return [
    { name: 'Claude Code', before: fixture('claude-ask'), update: fixture('claude-work'), key: 'j' },
    ...[63, 83, 96, 97].flatMap(cut => [compact(cut, 0), compact(cut, 1)]),
    { name: 'two halves', before: blue, update: red, key: 'j' },
    { name: 'partial read', before: blue, update: solid(41, 10), key: 'j' },
    { name: 'unsolicited', before: blue, update: red, key: '' },
    { name: 'synchronized', before: blue, update: '\x1b[?2026h' + red + '\x1b[?2026l', key: 'j' },
    ...(process.env.TERMINAL_REPLAY ? JSON.parse(readFileSync(process.env.TERMINAL_REPLAY, 'utf8')) : []),
  ]
}

// Compare the pixels of complete text rows, including their background.
function pixels(bytes) {
  const png = PNG.sync.read(bytes)
  assert.equal(png.width, width)
  assert.equal(png.height, rows * height + 4)
  return Array.from({ length: rows }, (_, i) => {
    let hash = 1
    for (let y = 2 + i * height; y < 2 + (i + 1) * height; y++) {
      for (let x = 5; x < width - 5; x++) {
        const offset = 4 * (y * width + x)
        hash = Math.imul(hash ^ png.data.readUInt32LE(offset), 16777619)
      }
    }
    return hash
  })
}

async function replay(page, cdp, recording) {
  const { name, before, update, key, cut = Math.floor(update.length / 2) } = recording
  assert.ok(cut > 0 && cut < update.length)
  let emit
  const host = new Shadow({
    cols: 123, rows, onData(cb) { emit = cb; return { dispose() {} } },
    write() {}, resize() {}, pause() {}, resume() {},
  }, solarizedDark, 10_000, null)
  const drawing = []
  const link = await host.attach(message => {
    if (message.type !== 'output') return
    drawing.push(page.evaluate(text => view.output(text), message.text).then(ok => {
      assert.ok(ok)
      link.input({ type: 'processed', sequence: message.sequence })
      return message.text
    }))
  })
  link.input({ type: 'processed', sequence: 0 })
  const reset = () => page.evaluate(async text => {
    await view.screen(123, 36, text)
    await nextFrame()
  }, before)
  const snap = async () => pixels(await page.screenshot())
  const captures = []
  let listening = false
  const frame = event => {
    void cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId })
    if (listening) captures.push(event.data)
  }
  cdp.on('Page.screencastFrame', frame)
  try {
    await reset()
    const initial = await snap()
    await page.evaluate(async text => { await view.output(text); await nextFrame() }, update)
    const final = await snap()
    const changed = final.flatMap((hash, i) => hash !== initial[i] ? [i] : [])
    assert.ok(changed.length >= 2, name + ' 必须改变至少两行')
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
    let blocks = 0
    for (let i = 0; i < 12; i++) {
      await reset()
      await page.evaluate(async ({ key, ms }) => {
        await nextFrame()
        if (ms) await new Promise(resolve => setTimeout(resolve, ms))
        if (key) view.terminal.input(key, true)
      }, { key, ms: (i % 5) * 3 })
      listening = true
      if (key) link.input({ type: 'text', text: key })
      emit(update.slice(0, cut))
      if (recording.gap) await delay(recording.gap)
      emit(update.slice(cut))
      await delay(8)
      await host.drain()
      const pieces = await Promise.all(drawing.splice(0))
      blocks += pieces.length
      assert.ok(pieces.join('') === update, '输出不是原有的字节顺序')
      await page.evaluate(() => nextFrame())
      await delay(18)
      listening = false
      assert.deepEqual(await snap(), final, name + ' 末屏')
    }
    await cdp.send('Page.stopScreencast')
    let mixed = 0
    let completed = 0
    for (const data of captures) {
      const image = pixels(Buffer.from(data, 'base64'))
      const old = changed.some(i => image[i] === initial[i])
      const fresh = changed.some(i => image[i] === final[i])
      if (old && fresh) mixed++
      if (changed.every(i => image[i] === final[i])) completed++
    }
    console.log(JSON.stringify({ name, cut, blocks, frames: captures.length, completed, mixed }))
    assert.ok(completed > 0, name + ' 没有抓到新画面')
    assert.equal(mixed, 0, name + ' 出现新旧行混在一起的画面')
    assert.equal(blocks, 12, name + ' 相邻两段没有合批')
  } finally {
    cdp.off('Page.screencastFrame', frame)
    link.close()
    await host.dispose()
  }
}

test('整屏更新分两段到达，合成帧没有半屏', async t => {
  const { page, errors } = await open({ viewport: { width, height: rows * height + 4 } })
  t.after(() => page.close())
  const bundle = buildSync({
    entryPoints: [require.resolve('./tests/page.ts')],
    loader: { '.css': 'text' }, bundle: true, format: 'iife', write: false,
  })
  await page.setContent('<!doctype html><body style="margin:0"></body>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.evaluate(() => {
    window.view = new TerminalScreen(document.body, { gpu: true, onText() {}, onSize() {} })
    if (!document.querySelector('.xterm-screen > canvas:not([class])')) throw new Error('WebGL 未启用')
  })
  const cdp = await page.context().newCDPSession(page)
  for (const scene of recordings()) {
    await t.test(scene.name, () => replay(page, cdp, scene))
  }
  assert.equal(errors.length, 0)
})
