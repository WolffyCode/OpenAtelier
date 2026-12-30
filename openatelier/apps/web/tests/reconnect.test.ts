/** Run the browser entry against the loopback application with private, inert providers. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Server, type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

const open = browserPages()
const main = join(import.meta.dirname, '../../cli/lib/main.js')
const reopen = '后台重启过，要管理插件，请重新打开 OpenAtelier'

/** A plugin of the user, which is the only kind that can be switched and removed. */
async function installNotes(dataRoot: string) {
  const env = { HOME: process.env.HOME, PATH: '/usr/bin:/bin', OA_DATA_ROOT: dataRoot }
  const command = (...args: string[]) => new Promise<string>((resolve, reject) => {
    execFile(process.execPath, [main, 'plugins', ...args, '--json'], { env }, (error, output) => error ? reject(error) : resolve(output))
  })
  const id = 'oa:user.notes'
  const manifest = { id, name: '笔记', version: '1.0.0', permissions: [], contributes: [], apis: [] }
  const offered = join(dataRoot, 'plugins', 'notes')
  mkdirSync(offered, { recursive: true, mode: 0o700 })
  writeFileSync(join(offered, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
  const { digest } = JSON.parse(await command('list')).plugins.find((item: { manifest: { id: string } }) => item.manifest.id === id)
  await command('install', '--input', JSON.stringify({ id, digest, grants: [] }))
}

async function workspace(t: TestContext) {
  const root = mkdtempSync('/tmp/oa-reconnect-')
  const { file, executablePath, dataRoot } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const { page, errors } = await open()
  let app: Awaited<ReturnType<typeof startWeb>>
  t.after(async () => {
    await page.close()
    await app?.close()
    discard(root)
    assert.deepEqual(errors, [])
  })
  app = await startWeb(file)
  await installNotes(dataRoot)
  const origin = app.origin
  const banner = page.locator('.oa-disconnect')
  const retry = banner.locator('.oa-retry')
  /** What stands over the plugins while they cannot be changed. Nothing most of the time. */
  const note = async () => (await page.locator('[data-oa-settings-page] [role=alert]').allTextContents()).join('')
  const add = page.getByRole('button', { name: '添加', exact: true })
  let management = 0
  page.on('websocket', socket => {
    if (socket.url().endsWith('/management')) management++
  })
  await page.goto(app.issueLaunchUrl())
  await page.locator('.oa-window').waitFor()
  await page.keyboard.press('Shift+Meta+KeyD')
  async function settings() {
    // A click outside the settings closes them, and they can still be seen while they leave.
    await page.locator('.oa-settings-layer[data-leaving]').waitFor({ state: 'detached' })
    if (await add.isVisible()) return
    await page.getByRole('button', { name: '设置', exact: true }).first().click()
    await page.getByText('插件市场', { exact: true }).click()
    await add.waitFor()
  }
  await settings()
  await t.waitFor(async () => assert.ok(await add.isEnabled()))
  return {
    page, banner, retry, note,
    async stop() {
      await app.close()
      await retry.waitFor()
    },
    async restart(mode: 'fresh' | 'resume') {
      app = await startWeb(file, { mode: () => mode })
      assert.equal(app.origin, origin)
    },
    async login() {
      const opened = page.context().waitForEvent('page')
      await page.evaluate(url => { window.open(url, '_blank', 'noopener') }, app.issueLaunchUrl())
      const fresh = await opened
      await fresh.locator('.oa-window').waitFor()
      await fresh.close()
      await retry.click()
    },
    async checkManagement() {
      await banner.waitFor({ state: 'hidden' })
      await settings()
      // Management waits up to four seconds between its attempts.
      await t.waitFor(async () => assert.equal(await note(), reopen), { timeout: 5000 })
      const attempts = management
      await page.getByRole('button', { name: '查有没有新版本' }).click()
      assert.equal(await note(), reopen)
      assert.ok(await add.isDisabled())
      await page.getByRole('tab', { name: '已安装' }).click()
      const toggles = page.locator('[data-oa-plugin-settings] [role=switch]')
      await toggles.first().waitFor({ state: 'attached' })
      assert.ok(await toggles.evaluateAll(items => items.every(item => item.matches(':disabled'))))
      assert.equal(management, attempts)
    },
  }
}

test('a renewed browser login reconnects the original page after management retries run out', async t => {
  const w = await workspace(t)
  await w.stop()
  await w.restart('fresh')
  await w.banner.getByText(/登录已过期/).waitFor()
  await wait(9000)
  assert.doesNotMatch(await w.note(), /后台重启过/)
  await w.login()
  await w.checkManagement()
})

test('a nine-second outage exhausts management attempts without ending automatic page recovery', async t => {
  const w = await workspace(t)
  await w.stop()
  await wait(9000)
  assert.doesNotMatch(await w.note(), /后台重启过/)
  await w.restart('resume')
  await w.checkManagement()
})

test('a refused management resume tells the connected page to reopen', async t => {
  const w = await workspace(t)
  await w.stop()
  await w.restart('resume')
  await w.checkManagement()
})

test('the page shows progress and each foreground, online and focus event interrupts the wait', async t => {
  const w = await workspace(t)
  const { page } = w
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'))
  await w.stop()
  assert.match(await w.banner.textContent() ?? '', /正在重新连接…/)
  for (const name of ['visibilitychange', 'online', 'focus']) {
    const failure = page.waitForEvent('requestfailed', { predicate: request => request.method() === 'POST', timeout: 1500 })
    await page.evaluate(event => {
      const target = event === 'visibilitychange' ? document : window
      target.dispatchEvent(new Event(event))
    }, name)
    await failure
    await page.waitForLoadState('networkidle')
  }
})

/** Cut the management connections as a network would, and keep the next ones waiting until the release. */
function managementLink(t: TestContext) {
  const live: Duplex[] = []
  const waiting: (() => void)[] = []
  let isHeld = false
  const { emit } = Server.prototype
  t.mock.method(Server.prototype, 'emit', function (this: Server, name: string, ...args: [IncomingMessage, Duplex]) {
    const deliver = () => Reflect.apply(emit, this, [name, ...args]) as boolean
    if (name !== 'upgrade' || !args[0].url?.endsWith('/management')) return deliver()
    live.push(args[1])
    if (!isHeld) return deliver()
    waiting.push(deliver)
    return true
  })
  return {
    drop() {
      isHeld = true
      for (const socket of live.splice(0)) socket.destroy()
    },
    release() {
      isHeld = false
      for (const deliver of waiting.splice(0)) deliver()
    },
  }
}

test('while only the management connection is retried nothing can be changed, and the same questions work afterwards', async t => {
  const link = managementLink(t)
  const { page, banner } = await workspace(t)
  await page.getByRole('tab', { name: '已安装' }).click()
  await page.locator('[data-oa-plugin-card="oa:user.notes"]').getByRole('button', { name: '笔记' }).click()
  const remove = page.getByRole('dialog', { name: '笔记' }).getByRole('button', { name: '卸载…' })
  await remove.click()
  const answer = page.getByRole('alertdialog').getByRole('button', { name: '卸载', exact: true })
  await answer.waitFor()

  link.drop()
  await page.getByRole('dialog', { name: '笔记' }).getByText('正在重新连接').waitFor()
  assert.ok(await answer.isDisabled())
  await page.keyboard.press('Escape')
  assert.ok(await remove.isDisabled())
  await page.keyboard.press('Escape')
  const controls = page.locator('[data-oa-plugin-settings] :is([role=switch], [aria-haspopup=menu])')
  assert.ok(await controls.evaluateAll(items => items.length > 1 && items.every(item => item.matches(':disabled'))))
  assert.equal(await banner.isVisible(), false)

  link.release()
  await t.waitFor(async () => assert.ok(await controls.evaluateAll(items => items.every(item => item.matches(':enabled')))), { timeout: 8000 })
  await page.locator('[data-oa-plugin-card="oa:user.notes"]').getByRole('button', { name: '笔记' }).click()
  await remove.click()
  link.drop()
  await t.waitFor(async () => assert.ok(await answer.isDisabled()))
  link.release()
  await t.waitFor(async () => assert.ok(await answer.isEnabled()), { timeout: 8000 })
  await answer.click()
  await page.locator('[data-oa-plugin-card="oa:user.notes"]').waitFor({ state: 'detached' })
})
