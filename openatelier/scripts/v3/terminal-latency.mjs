/** Node 24 after the workspace build. Run with node --test terminal-latency.mjs. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { session, focus } from './terminal-browser.mjs'
import { load, report } from './terminal-samples.mjs'
import { arm, sample } from './terminal-clock.mjs'

async function type(page, index) {
  await focus(page, index)
  const times = []
  let text = 'ready[0]>'
  for (let i = 0; i < 30; i++) {
    // Vary the phase relative to the last frame.
    await delay(25 + (i * 7) % 17)
    const char = String.fromCharCode(97 + i % 26)
    text += char
    await arm(page, 'keydown', text)
    await page.keyboard.press(char)
    times.push(await sample(page, index === 0 ? 'idle' : 'busy', i))
  }
  return times
}

test('空闲打字', async t => {
  console.log(JSON.stringify(load()))
  const { page } = await session(t)
  assert.ok(report('idle ms', await type(page, 0), { median: 16, p95: 33 }))
})

test('八个终端，两处刷屏，第三处打字', async t => {
  console.log(JSON.stringify(load()))
  const { page } = await session(t, 8)
  for (const i of [0, 1]) {
    await focus(page, i)
    await page.keyboard.type('yes ' + String(i).repeat(96))
    await page.keyboard.press('Enter')
  }
  await page.waitForFunction(() => [0, 1].every(i => pane(i).buffer().baseY > 100))
  const counts = () => page.evaluate(() => [0, 1].map(i => [pane(i).writes, pane(i).paints]))
  const before = await counts()
  const values = await type(page, 2)
  const after = await counts()
  console.log(JSON.stringify({ before, after }))
  assert.equal(await page.locator('.xterm-screen > canvas:not([class])').count(), 8)
  for (const i of [0, 1]) {
    assert.ok(after[i].every((n, j) => n > before[i][j]))
    await focus(page, i)
    await page.keyboard.press('Control+c')
    await page.waitForFunction(i => pane(i).rendered === 'ready[130]>', i)
  }
  assert.ok(report('busy ms', values, { p95: 50 }))
})

test('点终端到新提示符', async t => {
  console.log(JSON.stringify(load()))
  const { page } = await session(t)
  const values = []
  for (let i = 0; i < 30; i++) {
    await focus(page)
    await page.keyboard.press('Alt+Shift+Meta+KeyT')
    const button = page.getByText('终端', { exact: true }).last()
    await button.waitFor()
    await arm(page, 'pointerdown', 'ready[0]>')
    await button.click()
    values.push(await sample(page, 'open', i))
    await focus(page)
    await page.keyboard.press('Control+d')
    await page.waitForFunction(() => document.querySelectorAll('[data-tab]').length === 1 && pane(0)?.rendered === 'ready[0]>')
  }
  assert.ok(report('open ms', values, { max: 150 }))
})

test('点回原页签到一万行接回并画完', async t => {
  console.log(JSON.stringify(load()))
  const { page, home } = await session(t)
  const row = i => String(i).padStart(5, '0') + ' ' + 'x'.repeat(110)
  writeFileSync(join(home, 'history'), Array.from({ length: 11_000 }, (_, i) => row(i) + '\n').join(''))
  await focus(page)
  await page.keyboard.type('cat ~/history')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).buffer().baseY === 10_000 && pane(0).rendered === 'ready[0]>')
  const values = []
  for (let i = 0; i < 30; i++) {
    // Invalidate the preceding serialization without changing the number of rows.
    const expected = 'ready[0]>' + 'x'.repeat(i + 1)
    await page.keyboard.press('x')
    await page.waitForFunction(text => pane(0).rendered === text, expected)
    if (!i) await page.keyboard.press('Alt+Shift+Meta+KeyT')
    else await page.locator('[data-tab]:not([data-tab="term0"])').click()
    await page.waitForFunction(() => !pane(0))
    await arm(page, 'pointerdown', expected, 10_000)
    await page.locator('[data-tab="term0"]').click()
    values.push(await sample(page, 'attach', i))
    await page.evaluate(() => {
      const p = pane(0)
      const first = 11_001 - p.buffer().length
      for (let j = 0; j < 10_000; j++) {
        const expected = String(first + j).padStart(5, '0') + ' ' + 'x'.repeat(110)
        if (p.line(j) !== expected) throw new Error('历史行不符 ' + j)
      }
    })
    await focus(page)
  }
  assert.ok(report('attach ms', values, { max: 300 }))
})
