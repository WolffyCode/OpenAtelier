// Adapted from OpenAtelier 7875abbc, packages/oa/settings-about/tests/page.client.spec.ts.
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import assert from 'node:assert/strict'
import test from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type { DesktopUpdateControls, DesktopUpdateDetails } from '@openatelier/contracts-plugin'

declare global {
  interface Window {
    shellUpdates?: DesktopUpdateControls
    publishUpdate(state: DesktopUpdateDetails): void
    updateCalls: string[]
  }
}
const load = testPage('https://settings.test/')

test('the About mark outlives the page and confirmation is bound to one candidate', async (t) => {
  const { page, errors } = await load(async (browser) => {
    await browser.addInitScript(() => {
      let state: DesktopUpdateDetails = { source: 'feed', phase: 'available', version: '0.8.1' }
      const listeners = new Set<(value: DesktopUpdateDetails) => void>()
      window.updateCalls = []
      window.publishUpdate = (value) => {
        state = value
        for (const listener of listeners) listener(state)
      }
      window.shellUpdates = {
        async status() { return state },
        subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
        async check() { return state },
        async download(version) { window.updateCalls.push('download ' + version) },
        async cancelDownload() { window.updateCalls.push('cancel') },
        async install(version) { window.updateCalls.push('install ' + version) },
        async revealApplication() { window.updateCalls.push('reveal') },
      }
    })
  })
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(async () => { window.settings.connect(); await window.settings.open() })
  const mark = page.getByRole('img', { name: '有新版本' })
  await mark.waitFor()
  assert.deepEqual(await mark.evaluate(node => [getComputedStyle(node).width, getComputedStyle(node).height]), ['7px', '7px'])
  await page.getByRole('treeitem', { name: '关于', exact: true }).click()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const set = (value: Partial<DesktopUpdateDetails>) =>
    page.evaluate(value => window.publishUpdate({ phase: 'error', source: 'feed', version: '0.8.1', ...value }), value)
  await click('下载')
  await set({ phase: 'downloading', percent: 45 })
  await mark.waitFor({ state: 'hidden' })
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '45')
  await click('取消')
  await set({ phase: 'ready' })
  await mark.waitFor()
  await page.getByRole('treeitem', { name: '素页', exact: true }).click()
  await page.getByRole('treeitem', { name: '关于', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '下载', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '重启并更新', exact: true }).count(), 1)
  await set({ phase: 'ready', installInterrupted: true })
  const interrupted = page.getByText('上次更新未完成，仍在使用原版本。可重新安装。', { exact: true })
  await interrupted.waitFor()
  await click('重启并更新')
  await page.getByRole('alertdialog').waitFor()
  assert.equal(await page.getByRole('alertdialog').getByRole('heading').innerText(), '重启并更新 0.8.1？')
  assert.deepEqual(await page.getByRole('alertdialog').locator('p').allInnerTexts(), [
    '终端和对话都不会停', '安装期间窗口会关闭，请等应用自动重开，先不要手动打开。',
  ])
  await page.keyboard.press('Escape')
  await page.getByRole('alertdialog').waitFor({ state: 'hidden' })
  await click('重启并更新')
  await page.getByRole('alertdialog').getByRole('button', { name: '重启并更新', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.updateCalls), ['download 0.8.1', 'cancel', 'install 0.8.1'])
  await set({ phase: 'ready', version: '0.1.2' })
  await interrupted.waitFor({ state: 'hidden' })
  await set({ failure: 'download-integrity' })
  await page.getByText('下载的文件跟发布的不一致，请重新下载。').waitFor()
  await set({ failure: 'install-signature' })
  await page.getByText('安装包的签名不对，没有装，仍用原来的版本。').waitFor()
})

test('a browser sees the host version and no installation controls', async (t) => {
  const { page, errors } = await load()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(async () => { window.settings.connect(); await window.settings.open('oa:app.about') })
  await page.getByText('网页版，跟着后台更新').waitFor()
  assert.equal(await page.locator('[data-oa-update] button').count(), 0)
})
