/** Run separately in the idle queue. Measure the terminal host, excluding Chromium, the backend and shells. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { session, focus } from './terminal-browser.mjs'
import { load, report } from './terminal-samples.mjs'

test('八个终端各存一万行，静置五分钟后每秒采样一次', async t => {
  console.log(JSON.stringify(load()))
  const { page, home, dataRoot } = await session(t, 8)
  const row = i => String(i).padStart(5, '0') + ' 日志 ' + '测试'.repeat(22)
  writeFileSync(join(home, 'history'), Array.from({ length: 11_000 }, (_, i) => '\x1b[32m' + row(i) + '\x1b[0m\n').join(''))
  for (let i = 0; i < 8; i++) {
    await focus(page, i)
    await page.keyboard.type('cat ~/history')
    await page.keyboard.press('Enter')
    await page.waitForFunction(i => pane(i).buffer().baseY === 10_000 && pane(i).rendered === 'ready[0]>', i)
  }
  const full = async () => {
    await page.waitForFunction(() => panes().length === 8 && panes().every(p =>
      p.buffer().baseY === 10_000 && p.rendered === 'ready[0]>' && p.line(p.buffer().length - 2).startsWith('10999 ')))
    const first = await page.evaluate(() => panes().map(p => [p.buffer().length, p.line(0)]))
    for (const [length, line] of first) assert.equal(line, row(11_001 - length))
  }
  await full()
  const dir = join(dataRoot, 'run/terminal')
  const files = readdirSync(dir).filter(name => name.endsWith('.json'))
  assert.equal(files.length, 1)
  const { pid, started, shells } = JSON.parse(readFileSync(join(dir, files[0])))
  assert.equal(shells.length, 8)
  console.log(JSON.stringify({ filled: await page.evaluate(() => panes().map(p => [p.terminal.cols, p.terminal.rows])), ...load() }))
  await delay(300_000)
  const values = []
  for (let i = 0; i < 30; i++) {
    if (i) await delay(1000)
    assert.ok(alive({ pid, started }))
    const mib = Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024
    values.push(mib)
    console.log(JSON.stringify({ sample: 'memory', i: i + 1, mib, ...load() }))
  }
  await full()
  assert.ok(report('host MiB', values, { max: 350 }))
})
