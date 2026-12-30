/** Browser trials run against the built application with an isolated home and synthetic providers. */
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, identity, waitForEmpty } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { deployment, discard } from '../../apps/web/tests/deployment.ts'

const { chromium } = createRequire(new URL('../../../packages/oa/frontend/browser-test/package.json', import.meta.url))('playwright-core')

export async function until(description, read, timeout = 10_000) {
  const deadline = performance.now() + timeout
  do {
    const value = await read()
    if (value) return value
    await delay(25)
  } while (performance.now() < deadline)
  throw new Error('超时：' + description)
}

export function application(t) {
  const root = realpathSync(mkdtempSync('/tmp/oa-page-'))
  const { dataRoot, file, executablePath } = deployment(root, 'claude')
  const home = join(root, 'home')
  mkdirSync(home, { mode: 0o700 })
  mkdirSync(join(home, 'project'))
  writeFileSync(join(home, '.zshrc'), 'unset HISTFILE\nPROMPT="READY> "\n')
  const env = { HOME: home, TMPDIR: root, OA_DATA_ROOT: dataRoot, SHELL: '/bin/zsh', LANG: 'en_US.UTF-8',
    PATH: executablePath + ':/usr/sbin:/sbin' }
  const errors = []
  const guards = new Map()
  let browser
  let guard

  async function visit() {
    const child = fork(new URL('./switch-launch.mjs', import.meta.url), [file], {
      cwd: root, env, execArgv: [], timeout: 100_000, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    })
    let reply
    child.once('message', message => { reply = message })
    const [code] = await once(child, 'close')
    assert.equal(code, 0)
    assert.ok(reply?.guard, reply?.message)
    guard = reply.guard
    guards.set(guard.pid, guard)
    if (!browser?.isConnected()) browser = await chromium.launch({ headless: true, args: ['--disable-webgl'] })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write', 'notifications'] })
    page.setDefaultTimeout(10_000)
    page.on('pageerror', error => errors.push(error))
    page.on('dialog', async dialog => { errors.push(dialog.type()); await dialog.dismiss() })
    await page.addInitScript(() => {
      window.noticeCalls = []
      window.Notification = new Proxy(Notification, {
        construct() { window.noticeCalls.push('Notification'); return {} },
      })
      ServiceWorkerRegistration.prototype.showNotification = async () => { window.noticeCalls.push('showNotification') }
    })
    try { await page.goto(reply.url) } catch { throw new Error('未能打开本机登录页') }
    await page.getByRole('button', { name: '设置' }).first().waitFor()
    return page
  }

  t.after(async () => {
    try { await browser?.close() } finally {
      for (const owner of guards.values()) {
        if (alive(owner)) await guardClient(owner.path).quit()
        assert.ok(await waitForEmpty(async () => !alive(owner), 15_000))
      }
      discard(root)
    }
    assert.deepEqual(errors, [])
  })
  return { home, dataRoot, visit, get guard() { return guard } }
}

export const rows = target => target.locator('.xterm-rows')
export const see = (target, text) => rows(target).filter({ hasText: text }).waitFor()
export const focus = target => target.locator('.xterm-screen').click({ position: { x: 8, y: 8 } })

export async function openTerminal(page) {
  const cards = page.locator('[data-oa-card]')
  const previous = await cards.evaluateAll(list => list.map(card => card.dataset.oaCard))
  if (previous.length) await page.mouse.move(1130, 220)
  await page.keyboard.press('Shift+Meta+KeyD')
  await page.getByText('终端', { exact: true }).last().click()
  const card = page.locator('[data-oa-card]' + previous.map(id => ':not([data-oa-card="' + id + '"])').join(''))
  await see(card, 'READY>')
  return page.locator('[data-oa-card="' + await card.getAttribute('data-oa-card') + '"]')
}

export async function enter(target, line) {
  await focus(target)
  const keyboard = target.page().keyboard
  await keyboard.insertText(line)
  await keyboard.press('Enter')
}

export async function copyAll(target) {
  const page = target.page()
  await page.bringToFront()
  await focus(target)
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await page.keyboard.press('Meta+KeyA')
  await page.keyboard.press('Meta+KeyC')
  const text = await until('复制终端历史', () => page.evaluate(() => navigator.clipboard.readText()))
  return text.split(/\r?\n/)
}

export async function shell(card, name, directory) {
  await enter(card, 'print "' + name + ':$$:$PWD:"')
  await see(card, new RegExp(name + ':\\d+:'))
  const [, pid, cwd] = (await rows(card).textContent()).match(new RegExp(name + ':(\\d+):([^:]+):'))
  assert.equal(cwd, directory)
  return identity(Number(pid))
}

export async function closeTab(card) {
  await focus(card)
  const page = card.page()
  await page.keyboard.press('Alt+Shift+Meta+KeyW')
  await page.getByText('撤销', { exact: true }).waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 0)
}

export async function quit(page, app, lines) {
  await page.getByRole('button', { name: '设置' }).first().click()
  await page.getByRole('treeitem', { name: '关于' }).click()
  await page.getByRole('button', { name: '退出…' }).click()
  const question = await page.locator('dialog[open]').innerText()
  assert.ok(question.includes('还有 ' + lines.length + ' 个终端在跑'))
  for (const line of lines) assert.ok(question.includes('终端　' + line), question)
  await page.getByRole('button', { name: '结束并退出' }).click()
  await page.getByText('已经退出，可以关掉这个页面了').waitFor()
  await until('看守退出', () => !alive(app.guard))
}
