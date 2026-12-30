import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './queue-bar.browser.ts'

const open = testPage('https://chat.test/', { entry: 'tests/views/queue-bar.browser.ts', globalName: 'queueFixture' })
declare global {
  interface Window {
    queueFixture: typeof Fixture
    bar: ReturnType<typeof Fixture.mount>
  }
}

test('空队列隐藏，单条暂停也有提示，读错遮掉旧内容，重试后按新快照恢复', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(() => { window.bar = window.queueFixture.mount() })
  const bar = page.locator('.queue-bar')
  const heading = page.locator('.queue-heading')
  assert.equal(await bar.isVisible(), false)
  await page.evaluate(() => window.bar.show({ items: [{}] }))
  assert.equal(await heading.isVisible(), false)
  assert.equal(await page.getByText('第1句').isVisible(), true)
  await page.evaluate(() => window.bar.show({ items: [{}], held: true }))
  assert.match(await heading.textContent() ?? '', /1 条排队消息.*停着，发一句就接着发/)
  await heading.click()
  assert.equal(await page.locator('.queue-row').isVisible(), false)
  await heading.click()
  await page.evaluate(() => window.bar.show({ status: 'error', items: [{ text: '旧数据' }], held: true }))
  assert.equal(await page.locator('.queue-row').count(), 0)
  assert.doesNotMatch(await bar.textContent() ?? '', /停着|旧数据|条排队/)
  assert.match(await bar.innerText(), /排队的消息没读出来.*Request timed out after 60000ms/s)
  await page.getByRole('button', { name: '重试' }).click()
  assert.deepEqual(await page.evaluate(() => window.bar.calls), ['retry'])
  await page.evaluate(() => window.bar.show({ status: 'retrying', items: [{}] }))
  assert.equal(await page.locator('.queue-row').count(), 0)
  await page.evaluate(() => window.bar.show({ items: [{ text: '已读到' }] }))
  assert.equal(await page.getByText('已读到').isVisible(), true)
  await page.evaluate(() => window.bar.show({ held: true }))
  assert.equal(await bar.isVisible(), false)
  assert.deepEqual(errors, [])
})

test('按快照次序显示来源和附件，不能改别人发的，只锁派发中和正在操作的行', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(() => {
    window.bar = window.queueFixture.mount(260)
    window.bar.show({ held: true, pending: ['a'], items: [
      { id: 'z', text: '', attachments: [{ type: 'uploaded_file', id: 'file', path: '/example/f', fileName: '清单', size: 1, mimeType: 'text/plain' }] },
      { id: 'b', sender: { kind: 'agent_message', agentId: 'other', title: '清点文件' } },
      { id: 'a' }, { id: 'c', state: 'dispatching' },
      { id: 'd', sender: { kind: 'agent_notification', agentId: 'worker', event: 'permission-required' } },
      { id: 'e', sender: { kind: 'change_request_update', url: 'https://example.test/pr' } },
    ] })
  })
  const rows = page.locator('.queue-row')
  assert.deepEqual(await page.locator('.queue-body').allTextContents(), [
    '清单', '由「清点文件」发来第2句', '第3句', '第4句', '「worker」要你批准第5句', '合并请求有更新https://example.test/pr',
  ])
  assert.equal(await rows.nth(1).locator('button').count(), 2)
  assert.equal(await rows.nth(2).locator('button:disabled').count(), 3)
  assert.equal(await rows.nth(3).locator('button:disabled').count(), 3)
  assert.equal(await rows.nth(4).locator('button:enabled').count(), 2)
  assert.equal(await rows.nth(5).locator('button:enabled').count(), 2)
  assert.ok(await rows.evaluateAll(nodes => nodes.every(row => row.scrollWidth <= row.clientWidth)))
  const edit = rows.first().getByRole('button', { name: '编辑排队消息' })
  await page.evaluate(() => window.bar.change({ text: '别覆盖' }))
  assert.equal(await edit.isDisabled(), true)
  assert.equal(await edit.getAttribute('title'), '输入框里还有没发的')
  await page.evaluate(() => window.bar.change({
    text: '', attachments: [{ upload: 'uploading', localId: 'x', position: 0, attachment: null, fileName: 'x', progress: 0 }],
  }))
  assert.equal(await edit.isDisabled(), true)
  await page.evaluate(() => window.bar.change({ attachments: [] }))
  await edit.click()
  await rows.nth(1).getByRole('button', { name: '删除排队消息' }).click()
  assert.deepEqual(await page.evaluate(() => window.bar.calls), ['edit z', 'remove b'])
  assert.deepEqual(errors, [])
})

test('提前发只在接纳后通知当前视图，拒绝、异常、销毁后才成功均不通知', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(() => {
    window.bar = window.queueFixture.mount()
    window.bar.show({ items: ['declined', 'failed', 'accepted', 'waiting'].map(id => ({ id })) })
  })
  for (const button of await page.getByRole('button', { name: '插话发送' }).all()) await button.click()
  const expected = ['send declined', 'send failed', 'send accepted', 'sent', 'send waiting']
  assert.deepEqual(await page.evaluate(() => window.bar.calls), expected)
  await page.evaluate(() => { window.bar.dispose(); window.bar.accept() })
  assert.deepEqual(await page.evaluate(() => window.bar.calls), expected)
  assert.deepEqual(errors, [])
})
