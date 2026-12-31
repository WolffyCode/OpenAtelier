import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assertContinuity, counter, until } from './proof.mjs'
import { from, note, to } from './prepare.mjs'

/** Electron creates a fresh loopback endpoint each time. Never start the second application from here. */
export async function connect(work, root, previous) {
  const { chromium } = createRequire(join(work, 'packages/oa/frontend/browser-test/package.json'))('playwright-core')
  const file = join(root, 'profile/DevToolsActivePort')
  const endpoint = await until(() => {
    if (!existsSync(file)) return
    const [port, path] = readFileSync(file, 'utf8').trim().split('\n')
    if (!/^\d+$/.test(port) || !/^\/devtools\/browser\/[0-9a-f-]{36}$/.test(path)) return
    const address = 'ws://127.0.0.1:' + port + path
    if (address !== previous) return address
  })
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 30_000 })
  const page = await until(() => browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('http://127.0.0.1:')), 120_000)
  page.setDefaultTimeout(30_000)
  await page.locator('.stage').waitFor()
  await page.waitForFunction(() => document.querySelector('.oa-disconnect')?.hidden)
  return { browser, page, endpoint }
}

const button = (root, name) => root.getByRole('button', { name, exact: true })
const terminal = '.xterm-helper-textarea'

export async function startTerminal(page, root) {
  const file = join(root, 'counter')
  const marker = join(root, 'shell')
  await page.keyboard.press('Meta+Shift+KeyD')
  await page.locator('.gridTile').filter({ hasText: '终端' }).click()
  const editor = page.locator(terminal)
  for (let i = 0; i < 4 && !existsSync(marker); i++) {
    await page.locator('.xterm-screen').click()
    await editor.focus()
    await delay(700)
    await page.keyboard.type('echo $$ > ' + marker, { delay: 10 })
    await page.keyboard.press('Enter')
    for (let j = 0; j < 30 && !existsSync(marker); j++) await delay(100)
  }
  const pid = Number(readFileSync(marker, 'utf8').trim())
  // Print every number as well, so the terminal itself stays busy while the versions change.
  await page.keyboard.type('n=0; while [[ ! -f ' + root + '/finish ]]; do ((++n)); echo $$ $n | tee -a ' + file + '; sleep 0.3; done')
  await page.keyboard.press('Enter')
  await until(() => counter(file).length >= 3)
  const before = counter(file)
  assert.equal(before[0][0], pid)
  return { pid, before }
}

export async function checkTerminal(page, root, { pid, before }) {
  const file = join(root, 'counter')
  const n = counter(file).length
  await until(() => counter(file).length >= n + 3)
  assert.equal(assertContinuity(before, counter(file)), pid)
  writeFileSync(join(root, 'finish'), '')
  await page.locator('.xterm-screen').click()
  await page.locator(terminal).focus()
  await delay(800)
  const output = join(root, 'again')
  await page.keyboard.type('echo $$ > ' + output, { delay: 10 })
  await page.keyboard.press('Enter')
  await until(() => existsSync(output) && readFileSync(output, 'utf8').trim())
  assert.equal(Number(readFileSync(output, 'utf8').trim()), pid)
}

export async function about(page, version) {
  await page.locator('[data-id="oa:app.settings"]').first().click()
  await page.getByRole('treeitem', { name: '关于', exact: true }).click()
  const card = page.locator('[data-oa-update]')
  await card.getByText(version + ' · Beta', { exact: true }).waitFor()
  await card.getByText('已是最新', { exact: true }).waitFor()
  return card
}

// Restrict the artifact to the update card/dialog. Never capture a terminal, canvas or system desktop.
async function capture(locator, folder, name, expected) {
  const text = (await locator.innerText()).replace(/\s+/g, '')
  assert.match(text, expected)
  await locator.screenshot({ path: join(folder, name + '.png'), animations: 'disabled' })
}

export async function download(page, feed, assets, proof, checkKept) {
  const card = await about(page, from)
  assert.ok(feed.counts.checks > 0)
  feed.offer(assets, { corrupt: true })
  await button(card, '检查更新').click()
  await card.getByText(note, { exact: true }).waitFor()
  await button(card, '下载').waitFor()
  await capture(card, proof, 'offer', /^(?:BETA)?OpenAtelier0\.8\.0·Beta新版本0\.8\.1\d+MB验证自动安装和终端接续下载$/)
  await button(card, '下载').click()
  await card.getByText('下载的文件跟发布的不一致，请重新下载。', { exact: true }).waitFor({ timeout: 180_000 })
  assert.equal(feed.counts.downloads, 1)
  assert.equal(await button(card, '重启并更新').count(), 0)
  await checkKept()
  feed.offer(assets)
  await button(card, '再试一次').click()
  await button(card, '重启并更新').waitFor({ timeout: 180_000 })
  assert.equal(feed.counts.downloads, 2)
  await button(card, '重启并更新').click()
  const dialog = page.getByRole('alertdialog')
  await capture(dialog, proof, 'confirmation', /^重启并更新0\.8\.1？终端和对话都不会停安装期间窗口会关闭，请等应用自动重开，先不要手动打开。取消重启并更新$/)
  return button(dialog, '重启并更新')
}

export async function finish(page, proof) {
  const card = await about(page, to)
  await capture(card, proof, 'installed', /^(?:BETA)?OpenAtelier0\.8\.1·Beta已是最新检查更新$/)
  await button(page, '退出…').click()
  const end = button(page, '结束并退出')
  await end.waitFor()
  await end.click()
}
