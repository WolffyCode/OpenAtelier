/** Generate the daemon's actual delivery format, then display it through the chat plugin. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { testPage } from '../../../../packages/oa/frontend/browser-test/lib/index.js'
import {
  formatSubscriptionNotificationBody, subscriptionNotificationEvents,
} from '../../../../packages/oa/paseo-service/runtime/node_modules/@getpaseo/server/dist/server/server/agent/agent-subscriptions/internal/notification.js'
import {
  formatAgentMessage, projectAgentMessages,
} from '../../../../packages/oa/paseo-service/runtime/node_modules/@getpaseo/server/dist/server/server/agent/agent-messages/envelope.js'

const entry = fileURLToPath(new URL('../../../../packages/oa/plugins/chat/tests/views/thread-details.browser.ts', import.meta.url))
const open = testPage('https://notice.test/', { entry, globalName: 'details' })
const agentId = 'fixture-1'
const title = '检查登录'
const serverId = 'fixture-server'
function project(source, body) {
  const text = formatAgentMessage({ id: 'fixture-message', source, text: body })
  const [record] = projectAgentMessages({ type: 'user_message', text })
  assert.equal(record.detail.text, body)
  return record
}

async function inspect(t) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: {
    writeText: async text => { window.copied = text },
  } }))
  return async (item, heading) => {
    await page.evaluate(item => {
      window.copied = undefined
      window.details.show(item, 260)
    }, item)
    const toggle = page.locator('.detail-toggle')
    assert.equal(await toggle.textContent(), heading)
    await toggle.click()
    await page.locator('.code-box .copy').click()
    assert.equal(await page.evaluate(() => window.copied), item.detail.text)
  }
}

test('112 原生通知只预览答复、错误原因、请求标题或工具名，关闭不重复，特殊原话保留', async t => {
  const show = await inspect(t)
  const permission = { id: 'r', kind: 'tool', name: 'Bash', input: { title: '内层标题', command: 'echo sample' } }
  const cases = [
    ['finished', { lastAssistantMessage: '18 条全过了。\nError: 答复里的话' }, '做完了 · 18 条全过了。'],
    ['finished', {}, '做完了'],
    ['errored', { error: '没有配置\n第二行', lastAssistantMessage: '别的内容' }, '出错了 · 没有配置'],
    ['needs permission', { permissionRequest: { ...permission, title: '运行 "echo sample"' } }, '要你批准 · 运行 "echo sample"'],
    ['needs permission', { permissionRequest: permission }, '要你批准 · Bash'],
    ['was closed', {}, '关掉了'],
    ['was canceled', {}, '出错了'],
    ['was archived', {}, '关掉了'],
    ['was deleted', {}, '关掉了'],
    ['was archived', { undeliveredMessageId: 'q1' }, '关掉了 · Agent fixture-1 (检查登录) was archived before your queued message (q1) was delivered.'],
    ['host removed', {}, '出错了 · Host fixture-server was removed.'],
  ]
  for (const [reason, extra, expected] of cases) {
    const body = formatSubscriptionNotificationBody({ targetAgentId: agentId, serverId, title, reason, ...extra })
    const source = { kind: 'agent-notification', agentId, serverId, title, event: subscriptionNotificationEvents[reason] }
    await show(project(source, body), '「' + title + '」' + expected)
  }
})

test('113 有名、无名定时只预览正文第一行，普通文本和展开原文都保留', async t => {
  const show = await inspect(t)
  for (const header of ['Schedule "看打包" fired (id=sch_1, run=r_2).\n', 'Schedule fired (id=sch_1, run=r_2).\n', '']) {
    const body = header + '看一下打包过了没有。\n第二行。'
    await show(project({ kind: 'schedule' }, body), '定时发来 · 看一下打包过了没有。')
  }
})
