/** Set HTOP_BIN and ITERM_TERMINFO to absolute paths, then run node --test terminal-fullscreen.mjs. */
import assert from 'node:assert/strict'
import { copyFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { focus, session } from './terminal-browser.mjs'
import { picture, resize, revisit, see } from './terminal-interaction.mjs'

async function run(page, command) {
  await focus(page)
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).buffer().type === 'alternate')
}

async function restored(page) {
  await page.waitForFunction(() => pane(0).buffer().type === 'normal' && pane(0).rendered === 'ready[0]>')
}

test('vim 中文换行、翻页、缩窗、切回和退出', async t => {
  const { page, home } = await session(t)
  writeFileSync(join(home, 'doc'), Array.from({ length: 100 }, (_, i) => 'row-' + i).join('\n') + '\n')
  await run(page, 'vim -Nu NONE -i NONE ~/doc')
  await see(page, 'row-0')
  await page.keyboard.press('i')
  await page.keyboard.insertText('中文第一行')
  await page.keyboard.press('Enter')
  await page.keyboard.insertText('第二行')
  await see(page, '第二行row-0')
  await page.keyboard.press('Escape')
  await page.keyboard.press('PageDown')
  await page.waitForFunction(() => !pane(0).visible().some(line => line.includes('第一行')))
  await page.keyboard.type('gg')
  await see(page, '中文第一行')
  console.log(await resize(page))
  await see(page, '第二行row-0')
  // Cell data can precede the WebGL draw. Compare settled frames on both sides of the switch.
  async function pixels() {
    const grid = page.locator('.xterm-screen')
    let previous = await grid.screenshot()
    for (let i = 0; i < 5; i++) {
      const current = await grid.screenshot()
      if (previous.equals(current)) return current
      previous = current
    }
    throw new Error('vim 画面没有稳定下来')
  }
  const original = await pixels()
  const before = await picture(page)
  assert.equal(before.broken, 0)
  await revisit(page)
  await see(page, '第二行row-0')
  assert.deepEqual(await picture(page), before)
  const after = await pixels()
  assert.ok(original.equals(after), '切回后 vim 的像素有差异')
  await page.keyboard.type(':q!')
  await page.keyboard.press('Enter')
  await restored(page)
})

// A separate PTY with iTerm2's terminfo distinguishes htop's input handling from the app's.
async function reference(home, { cols, rows }) {
  const require = createRequire(new URL('../../../packages/oa/backend-core/terminal/package.json', import.meta.url))
  const { Terminal } = require('@xterm/headless')
  const terminal = new Terminal({ cols, rows, allowProposedApi: true })
  const env = { HOME: home, TERMINFO: process.env.ITERM_TERMINFO, TERM_PROGRAM: 'iTerm.app', LANG: 'en_US.UTF-8' }
  assert.ok(isAbsolute(env.TERMINFO) && statSync(join(env.TERMINFO, '78/xterm-256color')).isFile())
  const child = require('node-pty').spawn(join(home, 'htop'), ['-p', String(process.pid)], {
    cwd: home, name: 'xterm-256color', cols, rows, env,
  })
  const exited = new Promise(resolve => child.onExit(resolve))
  child.onData(data => terminal.write(data))
  terminal.onData(data => child.write(data))
  async function footer(pattern) {
    const deadline = performance.now() + 10_000
    while (performance.now() < deadline) {
      const line = terminal.buffer.active.getLine(rows - 1).translateToString(true)
      if (pattern.test(line)) return line
      await delay(30)
    }
    throw new Error('独立 htop 未出现预期状态')
  }
  try {
    await footer(/F3Search/)
    child.write('\x1bOR')
    await footer(/Search:/)
    child.write('中文')
    return (await footer(/Search: .+/)).split('Search: ').at(-1)
  } finally {
    child.kill()
    await exited
    terminal.dispose()
  }
}

test('htop 搜索中文、确认、滚动、缩窗、切回和退出', async t => {
  const { page, home } = await session(t)
  assert.ok(isAbsolute(process.env.HTOP_BIN))
  copyFileSync(process.env.HTOP_BIN, join(home, 'htop'))
  // Limit the process table to our own children, with enough rows to page down.
  writeFileSync(join(home, 'monitor'), [
    'pids=()',
    'trap "kill \\$pids 2>/dev/null" EXIT',
    'for i in {1..36}; do sleep 180 & pids+=($!); done',
    '~/htop -d 10 -p "${(j:,:)pids}"',
  ].join('\n'))
  await run(page, 'zsh ~/monitor')
  await see(page, 'sleep')
  const expected = await reference(home, await picture(page))
  const first = await page.evaluate(() => pane(0).visible().find(line => line.includes('sleep')).trim().split(' ')[0])
  for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowDown')
  await page.waitForFunction(left => {
    const top = pane(0).visible().find(line => line.includes('sleep'))
    return top && top.trim().split(' ')[0] !== left
  }, first)
  await page.keyboard.press('F3')
  await see(page, 'Search:')
  await page.keyboard.insertText('中文')
  await page.waitForFunction(() => pane(0).visible().some(line => /Search: .+/.test(line.trimEnd())))
  const search = (await picture(page)).lines.at(-1)
  assert.equal(search.split('Search: ').at(-1), expected)
  console.log({ chinese: search.includes('中文') })
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => !pane(0).visible().some(line => line.includes('Search:')))
  console.log(await resize(page))
  await see(page, 'sleep')
  await revisit(page)
  await see(page, 'sleep')
  const current = await picture(page)
  assert.equal(current.type, 'alternate')
  assert.equal(current.broken, 0)
  assert.ok(current.lines.filter(line => line.includes('sleep')).length > 1)
  await page.keyboard.press('q')
  await restored(page)
})
