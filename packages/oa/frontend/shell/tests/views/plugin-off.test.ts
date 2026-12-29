import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const open = testPage('https://plugins.test/', { entry: 'tests/plugin-page.ts' })

test('disabled plugins explain how to resume, with a written status only on single tabs', async (t) => {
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
    const card = page.locator(`[data-oa-card="${id}"]`)
    const name = id === 'notes' ? '笔记' : '终端'
    assert.equal(await card.locator('.cannotOpenTitle').textContent(), `「${name}」插件已停用`)
    assert.equal(await card.locator('.cannotOpenReason').textContent(), '里面的东西还在，启用以后就能接着用')
    assert.equal(await card.locator('.cannotOpenBadge svg').getAttribute('data-oa-icon'), 'nodes/plugin')
    assert.equal(await card.locator('.cannotOpenButton').textContent(), id === 'multi' ? '关闭页签' : '关闭卡片')
    const tab = card.locator(`[data-tab="${id}"]`)
    assert.equal(await tab.locator('[data-light]').getAttribute('data-light'), 'quiet')
    assert.deepEqual(await tab.locator('.statusWord').allTextContents(), id === 'multi' ? [] : ['插件已停用'])
  }
  await page.locator('[data-tab="other"]').click()
  assert.equal(await page.locator('[data-tab="multi"] .tabMark').getAttribute('title'), '插件已停用')
  await page.locator('[data-tab="multi"]').click()
  assert.equal(await page.locator('[data-tab="multi"] .statusWord').count(), 0)
  assert.equal(await page.locator('[data-oa-card="multi"] .cannotOpenTitle').textContent(), '「终端」插件已停用')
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
