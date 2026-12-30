/** What an opened tool shows. Text in it is never markup, and what was not reported is left out rather than made up. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './thread-details.browser.ts'

declare global {
  interface Window {
    details: typeof Fixture
    currentRow: ReturnType<typeof Fixture.show>
    opened: unknown[]
  }
}
type Detail = ToolCallTimelineItem['detail']
const open = testPage('https://tools.test/', { entry: 'tests/views/thread-details.browser.ts', globalName: 'details' })

async function tools(t: TestContext) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(() => { window.opened = [] })
  const texts = () => page.locator('.detail-body > *').evaluateAll(parts => parts.map((part) => {
    const lines = part.querySelectorAll('.code-lines > div')
    return lines.length ? [part.querySelector('.code-head span')!.textContent, ...[...lines].map(line => line.textContent)].join('|') : part.textContent
  }))
  return {
    page, texts, title: () => page.locator('.detail-toggle').textContent(),
    /** Show it closed, then open it. */
    async show(detail: Detail, state: Parameters<typeof Fixture.tool>[1] = {}) {
      await page.evaluate(([detail, state]) => {
        window.currentRow = window.details.show(window.details.tool(detail, state), 440, window.details.opening(window.opened))
      }, [detail, state] as const)
      assert.equal(await page.locator('.detail-body').count(), 0)
      await page.locator('.detail-toggle').click()
      return texts()
    },
    update: (detail: Detail, state: Parameters<typeof Fixture.tool>[1] = {}) =>
      page.evaluate(([detail, state]) => window.currentRow.update(window.details.tool(detail, state)), [detail, state] as const),
  }
}

test('a read file shows what the agent got, opens at its line, and tells an empty file from none', async (t) => {
  const { page, show, title, update, texts } = await tools(t)
  assert.deepEqual(await show({ type: 'read', filePath: 'src/a b.ts', content: '甲\n<b>乙</b>', offset: 12, limit: 2 }),
    ['文件src/a b.ts', '起始行12', '最多行数2', '内容|甲|<b>乙</b>'])
  assert.equal(await title(), '已读取 · src/a b.ts')
  await page.locator('.detail-link').click()
  assert.deepEqual(await page.evaluate(() => window.opened), [['src/a b.ts', 12]])
  assert.deepEqual(await show({ type: 'read', filePath: 'a.ts', content: '' }), ['文件a.ts', '内容|空文件'])
  assert.deepEqual(await show({ type: 'read', filePath: 'a.ts' }, { status: 'running' }), ['文件a.ts'])
  await update({ type: 'read', filePath: 'a.ts' }, { status: 'failed', error: '没有这个文件' })
  assert.equal(await title(), '读取 · 失败 · a.ts')
  assert.deepEqual(await texts(), ['文件a.ts', '错误|没有这个文件'])
})

test('a written file shows all that was written, and tells an empty file from nothing reported', async (t) => {
  const { page, show, title, update, texts } = await tools(t)
  assert.deepEqual(await show({ type: 'write', filePath: 'src/new.ts', content: 'const a = 1\n' }), ['文件src/new.ts', '写入的内容|const a = 1|'])
  assert.equal(await title(), '已写入 · src/new.ts')
  assert.deepEqual(await show({ type: 'write', filePath: 'b.ts', content: '' }), ['文件b.ts', '写入的内容|空文件'])
  assert.deepEqual(await show({ type: 'write', filePath: 'b.ts' }, { status: 'running' }), ['文件b.ts'])
  await update({ type: 'write', filePath: 'b.ts', content: '到了' })
  assert.deepEqual(await texts(), ['文件b.ts', '写入的内容|到了'])
  await page.locator('.detail-link').click()
  assert.deepEqual(await page.evaluate(() => window.opened), [['b.ts', undefined]])
})

test('an edit shows its changes, and an unfolded one stays so when the tool reports its end', async (t) => {
  const { page, show, title, update, texts } = await tools(t)
  const detail: Detail = { type: 'edit', filePath: 'src/c.ts', oldString: '甲\n乙', newString: '甲\n丙' }
  assert.deepEqual(await show(detail), ['文件src/c.ts', 'src/c.ts|  甲|- 乙|+ 丙'])
  assert.equal(await title(), '已编辑 · src/c.ts')
  assert.deepEqual(await show({ type: 'edit', filePath: 'c.ts' }, { status: 'running' }), ['文件c.ts'])
  const long: Detail = { type: 'edit', filePath: 'c.ts', newString: Array.from({ length: 60 }, (_, i) => '行' + i).join('\n') }
  await update(long, { status: 'running' })
  await page.getByRole('button', { name: '展开其余 44 行' }).click()
  await update({ ...long }, { status: 'failed', error: { message: '文件变了' } })
  assert.equal(await page.locator('.added').count(), 60)
  assert.match((await texts()).at(-1)!, /^错误\|.*文件变了/s)
})

test('a search shows its matches, files and pages, each to be opened, and says when there was nothing', async (t) => {
  const { page, show, title, texts } = await tools(t)
  assert.deepEqual(await show({ type: 'search', query: 'ttl', toolName: 'grep', content: 'a.ts:1:ttl', numFiles: 1, numMatches: 3, truncated: true, durationMs: 1234 }),
    ['查询ttl', '结果3 处匹配 · 1 个文件 · 只拿到一部分', '用时1.23 秒', '内容|a.ts:1:ttl'])
  assert.equal(await title(), '已搜索 · ttl')
  const filePaths = Array.from({ length: 23 }, (_, i) => 'src/f' + i + '.ts')
  const webResults = [{ title: '缓存', url: 'https://site.test/c' }, { title: '', url: 'https://site.test/d' }, { title: '坏', url: 'javascript:alert(1)' }]
  await show({ type: 'search', query: 'x', filePaths, webResults, annotations: ['注一', '注二'] })
  assert.equal(await page.locator('.detail-list').first().locator('a').count(), 20)
  await page.getByRole('button', { name: '展开其余 3 个' }).click()
  assert.equal(await page.locator('.detail-list').first().locator('a').count(), 23)
  const pages = page.locator('.detail-list').nth(1)
  assert.deepEqual(await pages.locator('div').allTextContents(), ['缓存', 'https://site.test/d', '坏'])
  assert.equal(await pages.locator('a').count(), 2)
  await pages.locator('a').first().click()
  await page.locator('.detail-list').first().locator('a').last().click()
  assert.deepEqual(await page.evaluate(() => window.opened), [['https://site.test/c'], ['src/f22.ts', undefined]])
  assert.equal((await texts()).at(-1), '说明|注一||注二')
  assert.deepEqual(await show({ type: 'search', query: '没有', toolName: 'grep', numFiles: 0, content: '' }),
    ['查询没有', '结果0 个文件', '内容没有搜到'])
  assert.deepEqual(await show({ type: 'search', query: '没有' }, { status: 'running' }), ['查询没有'])
})

test('a search whose result was not handed over does not claim that nothing was found', async (t) => {
  const { show } = await tools(t)
  for (const toolName of ['glob', 'web_search'] as const) {
    assert.deepEqual(await show({ type: 'search', query: '*.ts', toolName }), ['查询*.ts', '内容没有给出结果'])
  }
  assert.deepEqual(await show({ type: 'search', query: 'ttl', toolName: 'grep', numFiles: 0, filePaths: [], content: 'a.ts:1:ttl\nb.ts:2:ttl' }),
    ['查询ttl', '内容|a.ts:1:ttl|b.ts:2:ttl'])
})

test('a stopped tool never reads as done, and only a failed one is red', async (t) => {
  const { page, show, title } = await tools(t)
  const colors: Record<string, string> = {}
  for (const status of ['completed', 'canceled', 'failed'] as const) {
    await show({ type: 'shell', command: 'ls' }, { status, error: status === 'failed' ? '坏了' : null })
    colors[status] = await page.locator('.detail-toggle').evaluate(node => getComputedStyle(node).color)
    if (status === 'canceled') assert.equal(await title(), '运行命令 · 已停止 · ls')
  }
  assert.equal(colors.failed, 'rgb(224, 108, 117)')
  assert.equal(colors.canceled, colors.completed)
  assert.notEqual(colors.completed, colors.failed)
})
