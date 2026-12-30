/** After a build, start openatelier/apps/web/tests/trial.ts and run this file with its fresh login address in TRIAL_URL. */
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright-core'

const name = '计数界面'
const manifest = {
  id: 'oa:user.counter', name, version: '1.0.0',
  permissions: ['oa:frontend.run', 'oa:terminal.view', 'oa:terminal.read', 'oa:terminal.write'],
  frontend: 'frontend.mjs', apis: [], contributes: [{ kind: 'view', id: 'oa:user.counter.view', point: 'oa:terminal.view' }],
}
const frontend = `export function activate(context) {
  context.view('oa:user.counter.view', ({ root, model }) => {
    const counter = document.createElement('pre')
    const send = document.createElement('button')
    send.textContent = '查询进程'
    send.onclick = () => model.commands.text('echo active:$$:\\r')
    root.append(send, counter)
    const { info } = model.getSnapshot()
    model.commands.resize(info?.cols ?? 76, info?.rows ?? 18)
    return model.attach({
      async screen(cols, rows, text) { counter.textContent = text; return true },
      output(text) {
        if (counter.dataset.fail === 'async') return Promise.reject(new Error('drawing failed'))
        if (counter.dataset.fail === 'sync') throw new Error('drawing failed')
        counter.append(text)
        return Promise.resolve(true)
      },
      size() {},
    })
  })
}`

async function settings(page: Page) {
  await page.getByRole('button', { name: '设置' }).first().click()
  await page.getByRole('treeitem', { name: '界面插件' }).click()
}

async function closeSettings(page: Page) {
  await page.keyboard.press('Escape')
  await page.locator('.oa-settings-layer').waitFor({ state: 'detached' })
}

async function install(page: Page) {
  await settings(page)
  await page.getByRole('button', { name: '添加', exact: true }).click()
  const picker = page.waitForEvent('filechooser')
  await page.getByText('从文件安装…', { exact: true }).click()
  await (await picker).setFiles([
    { name: 'manifest.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(manifest)) },
    { name: 'frontend.mjs', mimeType: 'text/javascript', buffer: Buffer.from(frontend) },
  ])
  await page.getByRole('button', { name: '授权并安装' }).click()
  await page.getByRole('switch', { name }).click()
  await page.getByRole('switch', { name, checked: true }).waitFor()
  await closeSettings(page)
}

async function uninstall(page: Page) {
  await settings(page)
  await page.getByRole('button', { name, exact: true }).click()
  await page.getByRole('button', { name: '卸载…' }).click()
  await page.getByRole('button', { name: '卸载', exact: true }).click()
  await page.locator('[data-oa-plugin-card="oa:user.counter"]').waitFor({ state: 'detached' })
  await closeSettings(page)
}

async function open(page: Page, kind: string) {
  await page.keyboard.press('Shift+Meta+KeyD')
  await page.getByText(kind, { exact: true }).last().click()
}

async function failView(page: Page, pid: string, mode: 'sync' | 'async') {
  await install(page)
  const counter = page.locator('[data-oa-plugin="oa:user.counter"] pre')
  await counter.filter({ hasText: `tick:${pid}:3:` }).waitFor()
  const initial = await counter.textContent()
  const ticks = [...initial!.matchAll(/tick:(\d+):(\d+):/g)]
  const next = Number(ticks.at(-1)![2]) + 1
  await counter.filter({ hasText: `tick:${pid}:${next}:` }).waitFor()
  await counter.evaluate((node, value) => { node.dataset.fail = value }, mode)
  await page.getByText('插件「计数界面」已停止', { exact: true }).last().waitFor()
  const restored = page.locator('[data-oa-plugin="oa:terminal"] .xterm-rows')
  await restored.filter({ hasText: `tick:${pid}:${next + 1}:` }).waitFor()
  const screen = await restored.elementHandle()
  await uninstall(page)
  assert.equal(await screen.evaluate(node => node.isConnected), true)
}

async function replace(page: Page, address: string) {
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await page.goto(address)
  await page.getByRole('button', { name: '设置' }).first().waitFor()
  await open(page, '对话')
  const chat = await page.getByLabel('输入消息').elementHandle()
  await chat.fill('不要发送的草稿')
  await open(page, '终端')
  const rows = page.locator('.xterm-rows')
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.trim())
  await page.locator('.xterm-screen').click({ position: { x: 20, y: 30 } })
  await page.keyboard.type('i=0; while :; do printf "tick:$$:$((++i)):"; sleep 0.15; done\n')
  await rows.filter({ hasText: /tick:\d+:3:/ }).waitFor()
  const pid = /tick:(\d+):3:/.exec(await rows.textContent() ?? '')![1]!
  await failView(page, pid, 'sync')
  await failView(page, pid, 'async')
  await page.locator('.xterm-screen').click({ position: { x: 20, y: 30 } })
  await page.keyboard.press('Control+KeyC')
  await page.keyboard.type('echo "shell:$$:$i:"\n')
  await rows.filter({ hasText: /shell:\d+:\d+:/ }).waitFor()
  const text = await rows.textContent() ?? ''
  const end = /shell:(\d+):(\d+):/.exec(text)!
  assert.equal(end[1], pid)
  const ticks = [...text.matchAll(/tick:(\d+):(\d+):/g)].map(match => [match[1], Number(match[2])])
  assert.deepEqual(ticks, Array.from({ length: Number(end[2]) }, (_, index) => [pid, index + 1]))
  assert.equal(await chat.inputValue(), '不要发送的草稿')
  assert.equal(await chat.evaluate(input => input.isConnected), true)
  assert.deepEqual(errors, [])
  console.log(`Same shell ${pid}, ${ticks.length} consecutive ticks, same chat composer`)
}

async function toggle(page: Page, label: string, enabled: boolean) {
  await settings(page)
  await page.getByRole('switch', { name: label, checked: !enabled }).click()
  await page.getByRole('switch', { name: label, checked: enabled }).waitFor()
  await closeSettings(page)
}

async function userOnly(page: Page) {
  await install(page)
  await open(page, '终端')
  const output = page.locator('[data-oa-plugin="oa:user.counter"] pre').last()
  await page.waitForFunction(() => [...document.querySelectorAll('[data-oa-plugin="oa:user.counter"] pre')].at(-1)?.textContent?.trim())
  await page.getByText('查询进程', { exact: true }).last().click()
  await output.filter({ hasText: /active:\d+:/ }).waitFor()
  const mark = (await output.textContent())!.match(/active:\d+:/)![0]
  await toggle(page, name, false)
  await page.locator('.xterm-rows').filter({ hasText: mark }).waitFor()
  await toggle(page, name, true)
  await page.locator('[data-oa-plugin="oa:user.counter"] pre').filter({ hasText: mark }).waitFor()
  await page.reload()
  await page.locator('[data-oa-plugin="oa:user.counter"] pre').filter({ hasText: mark }).waitFor()
  await uninstall(page)
  await page.locator('.xterm-rows').filter({ hasText: mark }).waitFor()
}

const address = process.env.TRIAL_URL!
assert.equal(new URL(address).hostname, '127.0.0.1')
const browser = await chromium.launch({ headless: true, args: ['--disable-webgl'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  page.setDefaultTimeout(5000)
  await replace(page, address)
  await userOnly(page)
} finally { await browser.close() }
