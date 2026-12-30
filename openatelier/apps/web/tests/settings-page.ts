/** The settings of the real application, with what the user can do to them. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { lifecycleApis, type TerminalInfo } from '@openatelier/contracts-backend'
import type { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

const main = join(import.meta.dirname, '../../cli/lib/main.js')
type Open = ReturnType<typeof browserPages>
type Page = Awaited<ReturnType<Open>>['page']
export const ids = { panel: 'oa:settings', manager: 'oa:manager', user: 'oa:user.panel' } as const
export const pages = { design: 'oa:canvas.design', about: 'oa:app.about', installed: 'oa:manager.plugins.installed' } as const

const userManifest = {
  id: ids.user, name: '我的设置', version: '1.0.0', permissions: ['oa:settings.view', 'oa:frontend.run'], apis: [],
  icon: { glyph: 'general/edit', color: 'apricot' }, description: '换一种样子的设置', author: '示例作者', frontend: 'frontend.mjs',
  contributes: [{ kind: 'view', id: ids.user + '.view', point: 'oa:settings.view', label: '我的设置' }],
}
/** Draws every page the way the official panel does, with its names in a row above it. */
const userFrontend = `export function activate(context) {
  context.view('${ids.user}.view', ({ root, settings, ui }) => {
    const names = ui.element('div', ''), page = ui.element('div', ''), panel = ui.element('div', '', names, page)
    panel.style.cssText = 'position:absolute;inset:60px 90px 40px;padding:24px;overflow:auto;background:#282c34;border:1px solid #4b515d;border-radius:14px'
    if (globalThis.isPanelBroken) throw new Error('the panel of the user cannot be drawn')
    names.style.cssText = 'display:flex;gap:18px;padding-bottom:18px;margin-bottom:18px;border-bottom:1px solid #4b515d'
    let view
    function open(id) {
      const row = settings.rows().find(item => item.id === id || item.pages.some(below => below.id === id)) ?? settings.rows()[0]
      const below = row.pages.find(item => item.id === id)?.id ?? row.pages[0]?.id
      view?.dispose()
      view = settings.mount(page, row.id, { current: () => below, show: open, onShow: () => () => {}, scroller: panel,
        cover: node => { panel.append(node); return () => node.remove() }, footer: node => { panel.append(node); return () => node.remove() } }, open)
    }
    for (const row of settings.rows()) {
      const name = ui.element('button', '', row.label)
      name.onclick = () => open(row.id)
      names.append(name)
    }
    root.append(panel)
    open(settings.start)
    return () => { view?.dispose(); panel.remove() }
  })
}`

/** Where the code of an official plugin is made to throw, once the page has it, for as long as the test says. */
export const faults = {
  managerStart: ['const model = new PluginSettings(management);', 'manager cannot start'],
  panelStart: ['context.view(points.settingsView, (', 'panel cannot start'],
  terminalStart: ['context.view(terminalPoints.view', 'terminal cannot start'],
  panelDraw: ['const panel = (0, ', 'panel cannot be drawn'],
  aboutDraw: ['const { update, updates } = host;', 'about cannot be drawn'],
  updateDraw: ['const sizeOf = ({ bytes }) =>', 'update cannot be drawn'],
  designDraw: ['const { picked, done, question } = view;', 'design cannot be drawn'],
} as const
type Fault = keyof typeof faults

/** @param isBroken - Whether it throws from the start. Otherwise from the call of {@link setBroken} on. */
export async function breakPlugin(page: Page, fault: Fault, isBroken = true) {
  const [place, message] = faults[fault]
  await page.addInitScript((value) => { Object.assign(globalThis, { isBroken: value }) }, isBroken)
  await page.route(/\.js$/u, async (route) => {
    const response = await route.fetch()
    const body = await response.text()
    await route.fulfill({ response, body: body.replace(place, () => 'if (globalThis.isBroken) throw new Error("' + message + '");' + place) })
  })
}
export const setBroken = (page: Page, isBroken: boolean) =>
  page.evaluate((value) => { Object.assign(globalThis, { isBroken: value }) }, isBroken)

/** Lets a test cut every connection of the page. It cannot pass them on itself, as the backend only lets the page manage plugins. */
export async function cuttable(page: Page) {
  await page.addInitScript(() => {
    const sockets = new Set<WebSocket>()
    let isCut = false
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(isCut ? 'ws://127.0.0.1:1' : url, protocols)
        sockets.add(this)
      }
    }
    window.cutConnections = (next) => {
      isCut = next
      if (next) for (const socket of sockets) socket.close()
      sockets.clear()
    }
  })
}
declare global { interface Window { cutConnections(isCut: boolean): void } }

/** @param expected - Messages of the errors a test causes itself. Any other error of the page fails it. */
export async function application(t: TestContext, open: Open, options: Parameters<Open>[0] = {}, expected: string[] = []) {
  const root = mkdtempSync('/tmp/oa-settings-')
  const { file, dataRoot, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  let quits = 0
  // Terminals and quitting are the guard's, which does not run here. Something is always running, so quitting asks first.
  const running: TerminalInfo = {
    id: 'one', cwd: root, title: 'sleep 600', program: 'sleep 600', state: 'running', exitCode: null, attention: false, cols: 80, rows: 24,
    startedAt: new Date().toISOString(),
  }
  const capabilities = [
    { api: lifecycleApis.interrupted, kind: 'own', handle: () => ({ terminals: [running], conversations: [] }) },
    { api: lifecycleApis.quit, kind: 'own', handle: () => { quits++; return {} } },
  ] as unknown as NonNullable<Parameters<typeof startWeb>[1]>['capabilities'] & object
  let app = await startWeb(file, { capabilities })
  const { origin } = app
  const opened: Awaited<ReturnType<Open>>[] = []
  t.after(async () => {
    // A file that is still being changed on its way would fail once its page is gone.
    await Promise.all(opened.map(({ page }) => page.unrouteAll({ behavior: 'wait' })))
    await Promise.all(opened.map(({ page }) => page.close()))
    await app.close()
    discard(root)
    const unexpected = opened.flatMap(({ errors }) => errors).map(String).filter(error => !expected.some(message => error.includes(message)))
    assert.deepEqual(unexpected, [])
  })

  const env = { HOME: process.env.HOME, OA_DATA_ROOT: dataRoot, PATH: '/usr/bin:/bin' }
  const command = (action: string, input?: object) => new Promise<string>((resolve, reject) => {
    const given = input ? ['--input', JSON.stringify(input)] : []
    execFile(process.execPath, [main, 'plugins', action, '--json', ...given], { env, timeout: 15_000 },
      (error, output) => error ? reject(error) : resolve(output))
  })

  async function visit(prepare?: (page: Page) => Promise<void>) {
    const current = await open(options)
    opened.push(current)
    const { page } = current
    page.setDefaultTimeout(10_000)
    await prepare?.(page)
    await page.goto(app.issueLaunchUrl())
    await page.locator('.oa-window').waitFor()
    const row = (id: string) => page.locator('[data-oa-settings-row="' + id + '"]')
    const rescue = page.locator('[data-oa-rescue]')
    const content = page.locator('[data-oa-settings-page]')
    const strip = page.locator('.oa-settings-owner')
    const leaving = page.getByRole('dialog', { name: '退出 OpenAtelier？' })
    return {
      page, row, rescue, content, strip, leaving,
      repair: (id: string) => page.locator('[data-oa-repair="' + id + '"]'),
      gear: () => page.getByRole('button', { name: '设置', exact: true }).first().click(),
      /** The button leads to the question, and taking it back leaves everything running. */
      async asksToQuit(button = page.getByRole('button', { name: '退出…', exact: true })) {
        await button.click()
        await leaving.getByText('sleep 600').waitFor()
        await leaving.getByRole('button', { name: '取消' }).click()
        await leaving.waitFor({ state: 'detached' })
        assert.ok(await button.isVisible())
        assert.equal(quits, 0)
      },
      async quits() {
        await page.getByRole('button', { name: '退出…', exact: true }).click()
        await leaving.getByRole('button', { name: '结束并退出' }).click()
        await t.waitFor(() => { assert.equal(quits, 1) })
      },
    }
  }
  return {
    visit,
    /** Install the user's own panel and switch it on, which every window learns. */
    async cover() {
      const folder = dataRoot + '/plugins/panel'
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      writeFileSync(folder + '/manifest.json', JSON.stringify(userManifest), { mode: 0o600 })
      writeFileSync(folder + '/frontend.mjs', userFrontend, { mode: 0o600 })
      const { plugins } = JSON.parse(await command('list')) as { plugins: { digest: string; manifest: { id: string } }[] }
      const { digest } = plugins.find(({ manifest }) => manifest.id === ids.user)!
      await command('install', { id: ids.user, digest, grants: userManifest.permissions })
      await command('enable', { id: ids.user })
    },
    async stop() { await app.close() },
    async restart() {
      app = await startWeb(file, { capabilities, mode: () => 'resume' })
      assert.equal(app.origin, origin)
    },
  }
}
