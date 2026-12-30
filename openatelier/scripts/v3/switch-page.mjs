/** Drive the same real page and zsh in ordinary and deadline trials. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, identity } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { browserPages } from '../../../packages/oa/frontend/browser-test/lib/index.js'
import { until } from './switch-fixture.mjs'

const newPage = browserPages(['--disable-webgl'])
export const row = (page, text) => page.locator('.xterm-rows').filter({ hasText: text })
const read = file => readFileSync(file, 'utf8')
export async function visit(app, launch, open = newPage) {
  const window = await open({ viewport: { width: 1280, height: 860 } })
  app.pages.push(window)
  const { page, errors } = window
  const receipts = []
  const output = new Map()
  page.setDefaultTimeout(15_000)
  page.on('dialog', async dialog => { errors.push(dialog.type()); await dialog.dismiss() })
  page.on('websocket', ws => {
    const streams = new Map()
    ws.on('framesent', ({ payload }) => {
      const message = JSON.parse(payload)
      if (message.id === 'oa:app.update.saved') receipts.push(message.input)
      if (message.method === 'oa:terminal.attach') streams.set(message.subscriptionId, message.args[0].id)
    })
    ws.on('framereceived', ({ payload }) => {
      const { type, subscriptionId, item } = JSON.parse(payload)
      const id = streams.get(subscriptionId)
      if (type !== 'oa:stream.item' || !id) return
      if (item.type === 'screen') output.set(id, item.text)
      if (item.type === 'output') output.set(id, (output.get(id) ?? '') + item.text)
    })
  })
  try { await page.goto(launch.url) } catch {
    throw new Error('未能打开本机登录页')
  }
  await page.getByRole('button', { name: '设置' }).first().waitFor()
  return { page, receipts, output }
}

export async function openTerminal(page) {
  await page.keyboard.press('Shift+Meta+KeyD')
  await page.getByText('终端', { exact: true }).last().click()
  await row(page, 'demo').waitFor()
}

export async function type(target, command) {
  await target.locator('.xterm-screen').click({ position: { x: 8, y: 8 } })
  await target.page().keyboard.type(command)
  await target.page().keyboard.press('Enter')
}

/** The tab and its directory are shared records. This window's selection is saved separately. */
export async function waitForSavedTab(app, id, cwd) {
  const canvas = join(app.dataRoot, 'layout/canvas.json')
  const view = join(app.dataRoot, 'layout/last-view.json')
  await until('终端页签、目录和当前选择已落盘', () => {
    if (!existsSync(canvas) || !existsSync(view)) return false
    const { records } = JSON.parse(read(canvas)).data
    const tab = records.find(record => record.type === 'tab' && record.id === id)
    return tab?.kind === 'oa:terminal' && (cwd === undefined || tab.state?.cwd === cwd)
      && JSON.parse(read(view)).cards[tab.cardId]?.selected === id
  })
}

export async function count(app, page) {
  await openTerminal(page)
  writeFileSync(join(app.home, 'counter'), `print "history:$$:"
repeat 80 print ----
i=0
while true; do
  ((++i))
  print "tick:$$:$i:" >> "$HOME/ticks"
  print "tick:$$:$i:"
  if read -t 0.15 -r word; then
    print "received:$word:$$:"
    [[ "$word" == done ]] && break
  fi
done\n`)
  await type(page.locator('[data-oa-card]'), 'source "$HOME/counter"')
  await row(page, /tick:\d+:3:/).waitFor()
  const values = () => read(join(app.home, 'ticks')).trim().split('\n')
  const shell = identity(Number(values()[0].split(':')[1]))
  const host = await until('计数 shell 登记', () => app.hostOf(shell.pid))
  const id = host.shells.find(entry => entry.pid === shell.pid).id
  await waitForSavedTab(app, id)
  const current = () => {
    assert.ok(alive(shell) && alive(host))
    assert.equal(app.hostOf(shell.pid)?.pid, host.pid)
    const ticks = values()
    assert.deepEqual(ticks, ticks.map((_, i) => `tick:${shell.pid}:${i + 1}:`))
    return ticks.length
  }
  const advances = async before => until('计数继续', () => current() > before)
  return { current, advances, shell, host, id }
}
