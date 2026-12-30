import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const open = testPage('https://plugins.test/', { entry: 'tests/plugin-page.ts' })

async function windowWithPlugins(t: TestContext) {
  const { page, errors } = await open()
  t.after(() => page.close())
  const notes = page.locator('[data-oa-card="notes"]')
  const terminal = page.locator('[data-oa-card="single"]')
  const waitForPaint = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  async function publish(state: 'active' | 'disabled' | 'removed') {
    await page.evaluate(state => window.publishPlugins(state), state)
    await waitForPaint()
  }
  async function disconnect() {
    await page.evaluate(() => window.disconnectPlugins())
    await waitForPaint()
  }
  return { page, errors, notes, terminal, publish, disconnect, waitForPaint }
}

test('waiting for the first catalogue is neither a missing plugin nor a lost connection', async (t) => {
  const { notes, publish, waitForPaint } = await windowWithPlugins(t)
  await waitForPaint()
  assert.equal(await notes.locator('[data-oa-cannot-open],.statusWord').count(), 0)
  await publish('active')
  assert.equal(await notes.locator('.oa-plugin-view').textContent(), '笔记内容')
})

test('repeated disconnects unload user views without claiming the plugin is missing', async (t) => {
  const { page, errors, notes, terminal, publish, disconnect, waitForPaint } = await windowWithPlugins(t)
  await publish('active')
  for (let i = 0; i < 3; i++) {
    await disconnect()
    assert.equal(await notes.locator('.oa-plugin-view').count(), 0)
    assert.equal(await notes.locator('.statusWord').textContent(), '不在线')
    assert.equal(await notes.locator('.statusChip').getAttribute('data-light'), 'quiet')
    assert.equal(await notes.locator('.cannotOpenTitle').textContent(), '连接断了')
    assert.equal(await notes.locator('.cannotOpenReason').textContent(), '连上以后会自己接着用')
    assert.equal(await notes.locator('.cannotOpenBadge svg').getAttribute('data-oa-icon'), 'oi/database/disconnect')
    assert.equal(await notes.locator('.cannotOpenButton').textContent(), '关闭卡片')
    assert.equal(await terminal.locator('.oa-plugin-view').textContent(), '终端内容')
    await page.evaluate(() => window.connectPlugins('active'))
    await waitForPaint()
    assert.equal(await notes.locator('[data-oa-cannot-open="no-plugin"]').count(), 0)
    await publish('active')
    assert.equal(await notes.locator('.oa-plugin-view').textContent(), '笔记内容')
    assert.equal(await notes.locator('[data-oa-cannot-open],.statusWord').count(), 0)
  }
  assert.deepEqual(errors, [])
})

for (const state of ['disabled', 'removed'] as const) {
  test(`the next catalogue reflects a plugin ${state} in another window while disconnected`, async (t) => {
    const { page, notes, publish, disconnect } = await windowWithPlugins(t)
    await publish('active')
    await disconnect()
    assert.equal(await notes.locator('.statusWord').textContent(), '不在线')
    await page.evaluate(state => window.connectPlugins(state), state)
    await publish(state)
    const disabled = state === 'disabled'
    assert.equal(await notes.locator('.statusWord').textContent(), disabled ? '插件已停用' : '打不开')
    assert.equal(await notes.locator('.cannotOpenTitle').textContent(), disabled ? '「笔记」插件已停用' : '没有这个插件：「notes」')
    if (disabled) {
      await disconnect()
      assert.equal(await notes.locator('.statusWord').textContent(), '插件已停用')
    }
  })
}
