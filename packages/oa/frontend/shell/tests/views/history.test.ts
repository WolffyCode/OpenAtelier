import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openShell } from '../browser.ts'

test('history retries the failed page in place and ignores answers for a stale search or closed panel', async (t) => {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  await page.evaluate(() => window.historyTest.open())
  const calls = () => page.evaluate(() => window.historyTest.calls)
  const reply = (index: number, start: number, count: number, next: string | null) =>
    page.evaluate(args => window.historyTest.reply(...args), [index, start, count, next] as const)
  const rows = page.locator('.oa-find-rowTitle')
  const input = page.locator('.oa-find-input')
  const retry = page.getByRole('button', { name: '重试' })
  const results = page.locator('.oa-find-results')
  const bottom = () => results.evaluate((node) => { node.scrollTop = node.scrollHeight; return node.scrollTop })
  const waitForCalls = (length: number) => page.waitForFunction(n => window.historyTest.calls.length === n, length)

  await page.evaluate(() => window.historyTest.fail(0, '首页原始错误'))
  await page.getByText('首页原始错误', { exact: true }).waitFor()
  await retry.click()
  await reply(1, 0, 1, null)
  assert.equal(await rows.first().innerText(), '对话 0')
  await input.fill('工作区')
  await reply(2, 1, 200, 'cursor-2')
  assert.equal(await rows.count(), 200)
  const top = await bottom()
  assert.ok(top > 0)
  await waitForCalls(4)
  await page.evaluate(() => window.historyTest.fail(3, '第二页原始错误'))
  await page.getByText('第二页原始错误', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '工作区')
  assert.equal(await rows.count(), 200)
  assert.equal(await results.evaluate(node => node.scrollTop), top)
  await retry.click()
  await reply(4, 201, 200, 'cursor-3')
  assert.equal(await rows.count(), 400)
  assert.equal(await results.evaluate(node => node.scrollTop), top)
  await bottom()
  await waitForCalls(6)
  await reply(5, 401, 51, null)
  assert.deepEqual(await rows.allTextContents(), Array.from({ length: 451 }, (_, i) => '对话 ' + (i + 1)))
  const sort = [{ key: 'updated_at', direction: 'desc' }]
  const first = { sort, page: { limit: 200 } }
  const second = { search: '工作区', sort, page: { limit: 200, cursor: 'cursor-2' } }
  assert.deepEqual(await calls(), [first, first, { ...first, search: '工作区' }, second, second,
    { search: '工作区', sort, page: { limit: 200, cursor: 'cursor-3' } }])
  await rows.last().click()
  assert.deepEqual(await page.evaluate(() => window.historyTest.chosen), ['451'])

  await page.evaluate(() => window.historyTest.open())
  await input.fill('新词')
  await reply(7, 9, 1, null)
  await reply(6, 10, 2, null)
  assert.deepEqual(await rows.allTextContents(), ['对话 9'])
  await input.fill('关闭前')
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.historyTest.open())
  await reply(9, 12, 1, null)
  await page.evaluate(() => window.historyTest.fail(8, '迟到错误'))
  assert.deepEqual(await rows.allTextContents(), ['对话 12'])
  assert.equal(await retry.count(), 0)
  assert.deepEqual(errors, [])
})

test('the bell opens an empty panel with no badge and only a close button', async (t) => {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  const bell = page.locator('[data-id="oa:app.notifications"]')
  await bell.click()
  assert.equal(await bell.locator('.oa-bell-badge').count(), 0)
  assert.equal(await page.locator('[data-oa-notice-center] button').count(), 1)
  assert.equal(await page.locator('.oa-notice-empty').innerText(), '没有通知')
  assert.deepEqual(errors, [])
})

test('历史按更新时间降序搜目录和分支，截断只提示，保留服务给出的结果', async (t) => {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  await page.evaluate(() => window.historyTest.open())
  const input = page.locator('.oa-find-input')
  await input.fill('  feature  ')
  await page.evaluate(() => window.historyTest.reply(1, 42, 1, null, true))
  assert.deepEqual(await page.evaluate(() => window.historyTest.calls.at(-1)), {
    search: 'feature', sort: [{ key: 'updated_at', direction: 'desc' }], page: { limit: 200 },
  })
  assert.equal(await page.locator('.oa-find-rowTitle').innerText(), '对话 42')
  assert.match(await page.locator('.oa-find-rowSubtitle').innerText(), /elsewhere.*feature/)
  await page.getByText('只显示了部分结果，请缩小搜索范围').waitFor()
  await input.fill('   ')
  await page.evaluate(() => window.historyTest.reply(2, 0, 0, null))
  assert.deepEqual(await page.evaluate(() => window.historyTest.calls.at(-1)), {
    sort: [{ key: 'updated_at', direction: 'desc' }], page: { limit: 200 },
  })
  assert.equal(await page.getByText('只显示了部分结果，请缩小搜索范围').count(), 0)
  assert.deepEqual(errors, [])
})

test('a press in a menu that was opened from a panel reaches the menu, and any other press outside closes the panel', async (t) => {
  const { page, errors } = await openShell()
  t.after(() => page.close())
  await page.evaluate(() => {
    window.historyTest.open()
    const menu = document.createElement('div')
    menu.dataset.oaMenu = ''
    menu.style.cssText = 'position:fixed;left:0;top:0;z-index:11000'
    menu.innerHTML = '<button type="button">选我</button>'
    menu.onclick = () => { menu.dataset.pressed = '' }
    document.body.append(menu)
  })
  const panel = page.locator('[data-oa-modal]')
  await page.getByRole('button', { name: '选我' }).click()
  assert.equal(await page.locator('[data-oa-menu][data-pressed]').count(), 1)
  assert.equal(await panel.count(), 1)
  await page.mouse.click(4, page.viewportSize()!.height - 4)
  assert.equal(await panel.count(), 0)
  assert.deepEqual(errors, [])
})
