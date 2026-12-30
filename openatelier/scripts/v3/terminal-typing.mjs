/** Type into real local programs without submitting a command or a model request.
 * Supply CLAUDE_BIN, HIGHLIGHT_DIR and SUGGEST_DIR as absolute paths. */
import assert from 'node:assert/strict'
import { symlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { focus, session } from './terminal-browser.mjs'
import { arm, sample } from './terminal-clock.mjs'
import { load, report } from './terminal-samples.mjs'

const keys = 'echo abcdefghijklmnopqrstuvwxy'

function link(home, name, source) {
  assert.ok(source && isAbsolute(source), 'Missing absolute path for ' + name)
  symlinkSync(source, join(home, name))
}

async function measure(page, name) {
  const times = []
  const start = await page.evaluate(() => pane(0).buffer().cursorX)
  for (let i = 0; i < keys.length; i++) {
    await delay(25 + (i * 7) % 17)
    const text = keys.slice(0, i + 1)
    // Completion may have displayed the next character already. Require the cursor to advance too.
    await arm(page, 'keydown', { text: text.trimEnd(), column: start + text.length })
    await page.keyboard.press(keys[i])
    times.push(await sample(page, name, i))
  }
  return times
}

test('zsh 高亮和历史补全提示', async t => {
  console.log(JSON.stringify(load()))
  const { page, home } = await session(t)
  link(home, 'suggest', process.env.SUGGEST_DIR)
  link(home, 'color', process.env.HIGHLIGHT_DIR)
  writeFileSync(join(home, 'plugins'), [
    'source ~/suggest/zsh-autosuggestions.zsh',
    'source ~/color/zsh-syntax-highlighting.zsh',
    'print -s "' + keys + ' suggestion"',
    'PROMPT="color[0]>"',
  ].join('\n'))
  await focus(page)
  await page.keyboard.type('source ~/plugins')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).rendered === 'color[0]>' && pane(0).buffer().cursorX === 'color[0]>'.length)
  const times = await measure(page, 'rich')
  await page.waitForFunction(() => pane(0).rendered.endsWith(' suggestion'))
  assert.ok(await page.evaluate(() => {
    const b = pane(0).buffer()
    const line = b.getLine(b.baseY + b.cursorY)
    return !line.getCell('color[0]>'.length).isFgDefault() && !line.getCell(b.cursorX + 1).isFgDefault()
  }), '命令高亮和建议文本都应有颜色')
  assert.ok(report('rich ms', times, { median: 16, p95: 33 }))
})

test('Claude Code 输入框，仅打字', async t => {
  console.log(JSON.stringify(load()))
  const { page, home } = await session(t)
  link(home, 'interactive', process.env.CLAUDE_BIN)
  writeFileSync(join(home, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, theme: 'dark', projects: { [home]: { hasTrustDialogAccepted: true } },
  }))
  writeFileSync(join(home, 'offline'), [
    'export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1',
    'export ANTHROPIC_BASE_URL=http://127.0.0.1:1 ANTHROPIC_AUTH_TOKEN=offline-only',
    'exec ~/interactive --model sonnet --no-chrome --strict-mcp-config --tools ""',
  ].join('\n'))
  await focus(page)
  await page.keyboard.type('zsh ~/offline')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => pane(0).buffer().type === 'alternate' && pane(0).rendered.includes('❯'))
  const times = await measure(page, 'claude')
  await page.keyboard.press('Control+c')
  assert.ok(report('claude ms', times, { median: 16, p95: 33 }))
})
