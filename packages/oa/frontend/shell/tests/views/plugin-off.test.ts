import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const open = testPage('https://plugins.test/', { entry: 'tests/plugin-page.ts' })

test('disabling a plugin labels the selected tab and enabling it restores the original content', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  const tabs = ['single', 'multi', 'notes']
  async function checkContent() {
    for (const id of tabs) {
      const view = page.locator(`[data-oa-content="${id}"] .oa-plugin-view`)
      await view.locator('p').waitFor({ state: 'visible' })
      assert.equal(await view.textContent(), id === 'notes' ? '笔记内容' : '终端内容')
    }
    assert.equal(await page.locator('[data-oa-cannot-open],.statusWord').count(), 0)
  }
  await checkContent()
  await page.evaluate(() => window.publishPlugins('disabled'))
  await page.waitForFunction(() => document.querySelectorAll('[data-oa-cannot-open]').length === 3)
  for (const id of tabs) {
    const tab = page.locator(`[data-tab="${id}"]`)
    assert.deepEqual(await tab.locator('.statusWord').allTextContents(), ['插件已停用'])
    assert.ok(await tab.locator('.statusWord').isVisible())
    assert.equal(await tab.locator('.statusChip').getAttribute('data-light'), 'quiet')
  }
  const plate = page.locator('[data-oa-card="single"] [data-oa-cannot-open]')
  assert.equal(await plate.locator('.cannotOpenTitle').textContent(), '这一版还画不了这种内容')
  assert.equal(await plate.locator('.cannotOpenReason').textContent(), '「终端」插件已停用')
  await page.locator('[data-tab="other"]').click()
  assert.equal(await page.locator('[data-tab="multi"] .tabMark').getAttribute('title'), '插件已停用')
  await page.locator('[data-tab="multi"]').click()
  assert.equal(await page.locator('[data-tab="multi"] .statusWord').textContent(), '插件已停用')
  await page.evaluate(() => window.publishPlugins('active'))
  await page.waitForFunction(() => !document.querySelector('[data-oa-cannot-open]'))
  await checkContent()
  assert.deepEqual(errors, [])
})

test('a failed startup is not a disabled plugin even when enabled is false', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(() => window.publishPlugins('failed'))
  await page.waitForFunction(() => document.querySelectorAll('[data-oa-cannot-open]').length === 3)
  assert.equal(await page.locator('[data-tab="notes"] .statusWord').textContent(), '打不开')
  assert.equal(await page.locator('[data-tab="single"] .statusWord').textContent(), '打不开')
  assert.deepEqual(errors, [])
})
