/** Node 24 after the workspace build. Run with node --test terminal-bulk.mjs. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { focus, session } from './terminal-browser.mjs'
import { load, report } from './terminal-samples.mjs'

const bytes = 50 * 1024 * 1024
const rows = bytes / 80
const suffix = ' ' + 'x'.repeat(71)

function fixture(home) {
  const file = Buffer.alloc(bytes)
  for (let i = 0; i < rows; i++) file.write(String(i).padStart(6, '0') + suffix + '\r\n', i * 80)
  writeFileSync(join(home, 'log'), file)
  return createHash('sha256').update(file).digest('hex')
}

async function command(page) {
  await page.keyboard.type('stty -onlcr && cat ~/log')
  await page.waitForFunction(() => pane(0).rendered.endsWith('cat ~/log'))
}

async function transfer(page, digest) {
  await command(page)
  await page.evaluate(({ rows, suffix }) => {
    const p = pane(0)
    const chunks = []
    const reset = p.terminal.reset
    let resets = 0
    p.terminal.reset = function () {
      resets++
      return reset.call(this)
    }
    const last = String(rows - 1) + suffix
    let previous
    let worst = 0
    let frames = 0
    let frame
    window.result = undefined
    function tick(time) {
      if (previous) worst = Math.max(worst, time - previous)
      previous = time
      frames++
      frame = requestAnimationFrame(tick)
    }
    p.capture = chunk => chunks.push(chunk)
    window.addEventListener('keydown', event => {
      const start = event.timeStamp
      const clock = window.clock = { parsing: 0 }
      frame = requestAnimationFrame(tick)
      window.painted = (target, from, to, time) => {
        if (target !== p || to !== p.terminal.rows - 1 || p.rendered !== 'ready[0]>' ||
          p.line(p.buffer().length - 2) !== last) return
        window.painted = undefined
        window.clock = undefined
        const stages = { firstWrite: clock.write - start, parsing: clock.parsing, render: time - clock.parsed }
        p.capture = undefined
        p.terminal.reset = reset
        cancelAnimationFrame(frame)
        if (previous) worst = Math.max(worst, document.timeline.currentTime - previous)
        window.committed(submitted => {
          window.result = { ms: submitted - start, ...stages, resets, frames, worst, chunks }
        })
      }
    }, { once: true, capture: true })
  }, { rows, suffix })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !!window.result, null, { timeout: 120_000 })
  const value = await page.evaluate(async ({ rows, suffix }) => {
    const { chunks, ...stats } = window.result
    window.result = undefined
    const p = pane(0)
    const history = p.buffer().baseY
    const first = rows + 1 - p.buffer().length
    for (let i = 0; i < p.buffer().length - 1; i++) {
      if (p.line(i) !== String(first + i).padStart(6, '0') + suffix) throw new Error('历史行不符 ' + i)
    }
    const stream = chunks.join('')
    const begin = stream.indexOf('000000' + suffix)
    const end = stream.lastIndexOf(String(rows - 1) + suffix + '\r\n') + 80
    if (begin < 0 || end <= begin || /\d{6} x+/.test(stream.slice(0, begin) + stream.slice(end))) {
      throw new Error('日志边界不符')
    }
    // The file contains CRLF. Disable PTY newline expansion and compare the original bytes.
    const data = new TextEncoder().encode(stream.slice(begin, end))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
    return { ...stats, history, bytes: data.length, digest: hash.toHex() }
  }, { rows, suffix })
  return { ...value, intact: value.bytes === bytes && value.history === 10_000 && value.digest === digest && !value.resets }
}

test('50 MiB 到末行绘制、完整散列、一万行和最长帧', async t => {
  console.log(JSON.stringify(load()))
  const { page, home } = await session(t)
  const digest = fixture(home)
  await focus(page)
  const values = []
  for (let i = 0; i < 30; i++) {
    const value = await transfer(page, digest)
    console.log(JSON.stringify({ sample: 'bulk', i: i + 1, ...value, ...load() }))
    values.push(value)
  }
  const speed = report('MiB/s', values.map(v => 50_000 / v.ms), { min: 10 })
  const frames = report('longest frame ms', values.map(v => v.worst), { max: 50 })
  assert.equal(values.filter(v => v.intact && v.frames > 1).length, 30, '完整传输次数')
  assert.ok(speed && frames)
})

test('50 MiB 途中按 Ctrl+C 到画出中断状态的提示符', async t => {
  console.log(JSON.stringify(load()))
  const { page, home } = await session(t)
  fixture(home)
  await focus(page)
  const times = []
  for (let i = 0; i < 30; i++) {
    await command(page)
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => /^0\d{5} x/.test(pane(0).rendered))
    await page.evaluate(() => {
      window.elapsed = undefined
      window.addEventListener('keydown', function key(event) {
        if (!event.ctrlKey || event.code !== 'KeyC') return
        window.removeEventListener('keydown', key, true)
        window.painted = (p, from, to) => {
          if (p.rendered !== 'ready[130]>' || to !== p.terminal.rows - 1) return
          window.painted = undefined
          window.committed(time => { window.elapsed = time - event.timeStamp })
        }
      }, true)
    })
    await page.keyboard.press('Control+c')
    await page.waitForFunction(() => window.elapsed > 0)
    const ms = await page.evaluate(() => window.elapsed)
    times.push(ms)
    console.log(JSON.stringify({ sample: 'interrupt', i: i + 1, ms, ...load() }))
  }
  assert.ok(report('interrupt ms', times, { max: 300 }))
})
