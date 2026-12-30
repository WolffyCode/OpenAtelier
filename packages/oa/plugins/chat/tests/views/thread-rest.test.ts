import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AgentStreamMessage, AgentTimelineItem, ToolCallTimelineItem } from '@openatelier/contracts-backend'
import { testPage } from '@openatelier/frontend-browser-test'
import { displayRows, reuseRows } from '../../src/client/views/thread/rows.ts'
import { entry, page as history } from '../model/entries.ts'
import type * as Fixture from './thread-details.browser.ts'

declare global {
  interface Window {
    details: typeof Fixture
    currentRow: ReturnType<typeof Fixture.show>
    opened: unknown[]
    clipboardText: string
  }
}
const open = testPage('https://messages.test/', { entry: 'tests/views/thread-details.browser.ts', globalName: 'details' })

function tool(name: string, detail: ToolCallTimelineItem['detail']): ToolCallTimelineItem {
  return { type: 'tool_call', name, callId: 'c', status: 'completed', error: null, detail }
}

async function setup(t: TestContext) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(() => {
    window.opened = []
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { window.clipboardText = text },
    } })
  })
  const toggle = page.locator('.detail-toggle')
  const show = (item: AgentTimelineItem, opener = false) => page.evaluate(([json, opener]) => {
    const item: AgentTimelineItem = JSON.parse(json)
    const actions = opener ? { openAgent: async (id: string) => {
      window.opened.push(id)
      if (id === 'gone') throw new Error('对话已关闭')
    } } as ReturnType<typeof window.details.opening>['actions'] : undefined
    window.currentRow = window.details.show(item, 230, { actions, serverId: 'here' })
  }, [JSON.stringify(item), opener] as const)
  const update = (item: AgentTimelineItem) => page.evaluate(json => window.currentRow.update(JSON.parse(json)), JSON.stringify(item))
  async function copied(index: number) {
    await page.locator('.copy').nth(index).click()
    return page.evaluate(() => window.clipboardText)
  }
  return { page, show, update, toggle, copied }
}

test('092 抓取按原样展开提示、返回、状态和错误，不请求网址', async (t) => {
  const { page, show, update, toggle, copied } = await setup(t)
  const url = 'https://example.test/guide'
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  const detail = { type: 'fetch', url, prompt: '取正文', result: '<b>正文</b>\n', code: 200, codeText: 'OK' } as const
  const item = tool('WebFetch', detail)
  await show(item)
  assert.equal(await toggle.textContent(), '已抓取 · example.test/guide')
  assert.ok(await toggle.locator('.detail-preview').isVisible())
  const gaps = await toggle.locator('.detail-preview').evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node.previousSibling!)
    const titleEnd = range.getBoundingClientRect().right
    const text = node.firstChild!
    range.setStart(text, 1)
    range.setEnd(text, 2)
    const dot = range.getBoundingClientRect()
    range.setStart(text, 3)
    range.setEnd(text, 4)
    return [dot.left - titleEnd, range.getBoundingClientRect().left - dot.right] as const
  })
  assert.ok(gaps[0] > 0 && Math.abs(gaps[0] - gaps[1]) < 1)
  assert.equal(await page.locator('.code-box').count(), 0)
  await toggle.click()
  assert.deepEqual(await page.locator('.detail-field').allTextContents(), ['网址' + url, '状态200 OK'])
  assert.equal(await copied(0), detail.prompt)
  assert.equal(await copied(1), detail.result)
  await update({ ...item, status: 'failed', detail: { ...detail, result: '', code: 404, codeText: 'Not Found' }, error: '失效' })
  assert.equal(await toggle.textContent(), '抓取 · 失败 · example.test/guide')
  assert.ok(await toggle.locator('.detail-preview').isVisible())
  assert.deepEqual(await page.locator('.detail-field').allTextContents(), ['网址' + url, '状态404 Not Found'])
  assert.ok(await page.getByText('没有返回内容').isVisible())
  assert.equal(await copied(2), '失效')
  await update(tool('WebFetch', { type: 'fetch', url, bytes: 0, durationMs: 0 }))
  assert.equal(await page.locator('.code-box').count(), 0)
  assert.deepEqual(await page.locator('.detail-field').allTextContents(), ['网址' + url, '字节数0', '用时0 毫秒'])
  const long = 'http://example.test/' + 'x'.repeat(600)
  await update(tool('WebFetch', { type: 'fetch', url: long, code: 0 }))
  assert.deepEqual(await page.locator('.detail-field').allTextContents(), ['网址' + long, '状态0'])
  await toggle.click()
  assert.ok(await toggle.locator('.detail-preview').evaluate(node => node.scrollWidth > node.clientWidth))
  await toggle.click()
  await update(tool('WebFetch', { type: 'fetch', url, codeText: 'Unavailable' }))
  assert.deepEqual(await page.locator('.detail-field').allTextContents(), ['网址' + url, '状态Unavailable'])
  assert.deepEqual(requests, [])
})

test('093 未知工具展开输入、输出、错误，长结果可复制，进度原地更新', async (t) => {
  const { show, page, toggle, update, copied } = await setup(t)
  const input = { file: '例子' }
  const output = '首行\n' + '文'.repeat(2100000) + '\n末行'
  const item = tool('demo', { type: 'unknown', input, output })
  await show(item)
  assert.equal(await toggle.textContent(), 'demo · 已完成')
  await toggle.click()
  assert.deepEqual(JSON.parse(await copied(0)), input)
  assert.ok(await page.getByText('展开全部').isVisible())
  assert.ok(await copied(1) === output)
  await update({ ...item, status: 'failed', error: { code: 7 }, detail: { type: 'unknown', input: '', output: null } })
  assert.equal(await toggle.textContent(), 'demo · 失败')
  assert.equal(await toggle.innerText(), 'demo · 失败')
  assert.deepEqual(await page.locator('.code-head span').allTextContents(), ['输入', '输出', '错误'])
  assert.equal(await copied(0), '')
  assert.equal(await copied(1), 'null')
  assert.deepEqual(JSON.parse(await copied(2)), { code: 7 })
  const progress = tool('task', { type: 'plain_text', label: '扫描', text: '第一步\n等待中' })
  await show({ ...progress, status: 'running', error: null })
  assert.equal(await toggle.textContent(), '扫描 · 执行中 · 第一步')
  await toggle.click()
  assert.equal(await page.locator('.detail-field').count(), 0)
  assert.equal(await copied(0), '第一步\n等待中')
  await update({ ...progress, detail: { type: 'plain_text', text: '完成' } })
  assert.equal(await copied(0), '完成')
  await update({ ...progress, detail: { type: 'plain_text' }, status: 'canceled', error: null })
  assert.equal(await toggle.textContent(), 'task · 已停止')
  assert.equal(await page.locator('.code-box').count(), 0)
})

test('096 同一轮压缩在原位置完成，轮结束和翻页只刷新未结束的压缩行', () => {
  const start = entry(1, { type: 'compaction', status: 'loading', trigger: 'auto', preTokens: 42000 })
  const other = entry(2, { type: 'assistant_message', text: '继续' })
  const finish = entry(3, { type: 'compaction', status: 'completed' })
  const pages = [history([start, other])]
  const before = structuredClone(pages)
  const active = { running: true, turnId: 't' }
  const live = [] as const
  const rows = displayRows(pages, live, active)
  assert.ok(rows[0]?.compacting)
  assert.equal(displayRows(pages, live, active), rows)
  const stopped = displayRows(pages, live, { running: false })
  assert.ok(!stopped[0]?.compacting)
  assert.notEqual(rows[0], stopped[0])
  assert.equal(rows[1], stopped[1])
  assert.equal(reuseRows(rows, displayRows([...pages], live, { running: true, turnId: 'another' }))[0]?.compacting, undefined)
  const done = reuseRows(rows, displayRows([...pages, history([finish])], live, active))
  assert.equal(done.length, 2)
  assert.equal(done[0]?.id, rows[0]?.id)
  assert.deepEqual(done[0]?.item, { ...start.item, status: 'completed' })
  assert.equal(done[0]?.compacting, undefined)
  assert.equal(done[1], rows[1])
  const streamed: AgentStreamMessage = { type: 'agent_stream', payload: {
    agentId: 'local', timestamp: finish.timestamp, epoch: 'one', seq: 3,
    event: { type: 'timeline', turnId: 't', provider: 'codex', item: finish.item },
  } }
  const appended = displayRows(pages, [streamed], active)
  assert.deepEqual(appended, done)
  assert.deepEqual(pages, before)
  assert.equal(displayRows([...pages, history([{ ...finish, turnId: 'another' }])], live).length, 3)
})

test('096 第二次压缩已经结束，第一次缺失的结尾不能又显示成正在压缩', () => {
  const pages = [history([
    entry(1, { type: 'compaction', status: 'loading' }),
    entry(2, { type: 'compaction', status: 'loading', trigger: 'manual' }),
    entry(3, { type: 'compaction', status: 'completed', preTokens: 123 }),
  ])]
  const rows = displayRows(pages, [], { running: true })
  assert.equal(rows.length, 2)
  assert.equal(rows[0]?.compacting, undefined)
  assert.deepEqual(rows[1]?.item, { type: 'compaction', status: 'completed', trigger: 'manual', preTokens: 123 })
})

test('096 没有结尾不写已完成，无压缩前计数不编零', async (t) => {
  const { page, show, update } = await setup(t)
  await show({ type: 'compaction', status: 'loading' })
  assert.equal(await page.locator('.compaction').textContent(), '上下文压缩未收到结束记录')
  await update({ type: 'compaction', status: 'completed', trigger: 'manual', preTokens: 0 })
  assert.equal(await page.locator('.compaction').textContent(), '上下文已压缩 · 手动 · 压缩前 0 tokens')
})

test('111 同主机来源可打开，正文按原文复制，缺动作、外部来源、打开失败和空正文', async (t) => {
  const { show, page, copied } = await setup(t)
  const message = (id: string, text: string, serverId?: string): ToolCallTimelineItem => ({
    ...tool('agent_message', { type: 'plain_text', text: '旧内容', icon: 'bot' }),
    agentMessage: { event: 'message', sender: { id, title: '查配置', serverId }, text },
  })
  const body = '<img>\n  结果'
  await show(message('origin', body), true)
  assert.equal(await page.locator('.message-source').textContent(), '由「查配置」发来')
  assert.equal(await page.locator('.bubble').textContent(), body)
  assert.equal(await page.locator('img,[aria-label="回退"]').count(), 0)
  await page.locator('.message-source button').click()
  assert.deepEqual(await page.evaluate(() => window.opened), ['origin'])
  assert.equal(await copied(0), body)
  await show(message('explicit', body, 'here'), true)
  await page.locator('.message-source button').click()
  assert.deepEqual(await page.evaluate(() => window.opened), ['origin', 'explicit'])
  await show(message('gone', ''), true)
  await page.locator('.message-source button').click()
  assert.equal(await page.locator('[data-failed]').getAttribute('title'), '没打开 · 对话已关闭')
  await show(message('other', body, 'remote'), true)
  assert.equal(await page.locator('.message-source button').count(), 0)
  await show(message('local', ''))
  assert.equal(await page.locator('.message-source button').count(), 0)
  assert.equal(await page.locator('.bubble').textContent(), '')
})

test('112 四类通知和合并请求显示来源、第一行和全文，不把通知画成自己发的话', async (t) => {
  const { show, page, toggle, copied } = await setup(t)
  const text = '第一行\n第二行'
  for (const [name, title] of Object.entries({
    agent_finished: '做完了', agent_errored: '出错了', agent_needs_permission: '要你批准', agent_closed: '关掉了',
  })) {
    await show(tool(name, { type: 'plain_text', label: '同伴', icon: 'bot', text }))
    assert.equal(await toggle.textContent(), '「同伴」' + title + ' · 第一行')
    await toggle.click()
    assert.equal(await page.locator('.detail-field').textContent(), '来源同伴')
    assert.equal(await copied(0), text)
    assert.equal(await page.locator('.userRow').count(), 0)
  }
  const url = 'https://example.test/pull/42'
  await show(tool('change_request_update', { type: 'plain_text', label: url, text }))
  assert.equal(await toggle.textContent(), '合并请求有更新 · ' + url)
  await toggle.click()
  assert.equal(await page.locator('.detail-field').textContent(), '网址' + url)
  assert.equal(await copied(0), text)
  await show(tool('agent_closed', { type: 'plain_text', text: '' }))
  assert.equal(await toggle.textContent(), '关掉了')
})

test('113 定时发来的全文、空内容和错误按原值显示', async (t) => {
  const { show, update, toggle, copied, page } = await setup(t)
  const item = tool('heartbeat', { type: 'plain_text', text: '到时间了\n确认打包', icon: 'sparkles' })
  await show(item)
  assert.equal(await toggle.textContent(), '定时发来 · 到时间了')
  await toggle.click()
  assert.equal(await copied(0), '到时间了\n确认打包')
  await update({ ...item, status: 'failed', error: '未执行', detail: { type: 'plain_text', text: '' } })
  assert.equal(await toggle.textContent(), '定时发来 · 失败')
  assert.ok(await page.getByText('空内容').isVisible())
  assert.equal(await copied(1), '未执行')
})
