/** Run against a built application with node --test. Inspect real PTY redraws in Chromium. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { focus, session } from './terminal-browser.mjs'

const require = createRequire(new URL('../../../packages/oa/plugins/terminal/package.json', import.meta.url))
const { PNG } = require('pngjs')

test('51 次真实按键，上下半屏相隔 2.5 毫秒写入', async t => {
  const { page, home } = await session(t)
  await focus(page)
  writeFileSync(join(home, 'paint.pl'), String.raw`
    syswrite STDOUT, "\e[?1049h\e[?25lREADY";
    my $n = 0;
    while (sysread STDIN, my $key, 1) {
      last if $key eq "q";
      next unless $key eq "j";
      ++$n;
      select undef, undef, undef, ($n % 17) / 1000;
      my $color = $n % 2 ? "230;30;30" : "30;35;230";
      for my $base (0, 10) {
        my $block = "";
        for my $row ($base + 1 .. $base + 10) {
          $block .= "\e[$row;1H\e[48;2;" . $color . "m" . (" " x 65) . "\e[0m";
        }
        $block .= "\e[20;70HFIN$n " if $base;
        syswrite STDOUT, $block;
        select undef, undef, undef, 0.0025 unless $base;
      }
    }
    syswrite STDOUT, "\e[?25h\e[?1049l";
  `)
  await page.keyboard.type('stty raw -echo; perl ~/paint.pl; stty sane')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).buffer().type === 'alternate' && pane(0).visible().some(line => line.includes('READY')))
  const grid = await page.evaluate(() => {
    const p = pane(0)
    const { x, y, height } = document.querySelector('.xterm-screen').getBoundingClientRect()
    return { x: Math.floor(x + 40), y: Math.floor(y), row: height / p.terminal.rows }
  })
  const cd = await page.context().newCDPSession(page)
  const frames = []
  cd.on('Page.screencastFrame', e => {
    void cd.send('Page.screencastFrameAck', { sessionId: e.sessionId })
    frames.push(e.data)
  })
  await cd.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 })
  for (let i = 1; i <= 51; i++) {
    await page.keyboard.press('j')
    await page.waitForFunction(n => pane(0).visible()[19].trimEnd().endsWith('FIN' + n), i)
    await delay(19 + i % 6)
  }
  await delay(90)
  await cd.send('Page.stopScreencast')
  let mixed = 0
  let changes = 0
  let previous
  for (const data of frames) {
    const png = PNG.sync.read(Buffer.from(data, 'base64'))
    function color(row) {
      const y = Math.floor(grid.y + grid.row * (row + 0.5))
      const index = (y * png.width + grid.x) * 4
      if (png.data[index] > 160) return 'red'
      if (png.data[index + 2] > 160) return 'blue'
    }
    const top = color(2)
    const bottom = color(17)
    if (top && bottom && top !== bottom) mixed++
    if (top && top === bottom && top !== previous) {
      previous = top
      changes++
    }
  }
  console.log(JSON.stringify({ frames: frames.length, changes, mixed }))
  assert.equal(previous, 'red')
  assert.equal(changes, 51)
  assert.ok(mixed <= 1, '超出优化前 51 次按键的 1 张混色帧')
  await page.keyboard.press('q')
  await page.waitForFunction(() => pane(0).buffer().type === 'normal')
})

test('Vim 连续翻页 400 次，提交的正文行号始终连续', async t => {
  const { page, home } = await session(t)
  writeFileSync(join(home, 'lines'), Array.from({ length: 20_000 }, (_, i) =>
    String(i + 1).padStart(6, '0') + ' ' + 'lorem ipsum dolor '.repeat(4)).join('\n'))
  await focus(page)
  await page.keyboard.type('vim -Nu NONE -i NONE ~/lines')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).visible()[0].startsWith('000001'))
  await page.keyboard.press('Control+f')
  await page.waitForFunction(() => !pane(0).visible()[0].startsWith('000001'))
  await page.evaluate(() => {
    const stats = window.pagination = { frames: 0, mixed: 0, top: pane(0).visible()[0] }
    let rows
    let queued = false
    window.painted = p => {
      rows = p.visible().slice(0, -1)
      if (queued) return
      queued = true
      window.committed(() => {
        queued = false
        const numbers = rows.map(line => Number.parseInt(line, 10))
        stats.frames++
        if (numbers.some((n, i) => n !== numbers[0] + i)) stats.mixed++
        else stats.top = rows[0]
      })
    }
  })
  for (let i = 0; i < 400; i++) {
    const before = await page.evaluate(() => window.pagination.top)
    await page.keyboard.press('Control+f')
    await page.waitForFunction(line => window.pagination.top !== line, before, { polling: 20 })
    await delay(20 + i % 17)
  }
  const { frames, mixed } = await page.evaluate(() => window.pagination)
  console.log(JSON.stringify({ frames, mixed }))
  assert.ok(frames >= 400)
  assert.equal(mixed, 0)
  await page.keyboard.type(':q!')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).buffer().type === 'normal')
})
