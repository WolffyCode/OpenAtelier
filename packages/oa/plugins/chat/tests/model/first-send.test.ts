import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { methods, type AgentMessageReceipt, type AgentSnapshotPayload, type Args } from '@openatelier/contracts-backend'
import { canSend, canStop, createChatModel } from '../../src/client/model/index.ts'
import { agent, disconnected, fixture, flush } from './fixtures.ts'
import { savedDraft } from '../../src/client/plugin/draft.ts'

const file = { type: 'uploaded_file', id: 'file', path: '/test/file', fileName: '说明.txt', mimeType: 'text/plain', size: 3 } as const
const running = { ...agent, status: 'running' as const, title: '第一句' }

async function starting(t: TestContext) {
  const gate = Promise.withResolvers<AgentSnapshotPayload>()
  const reply = Promise.withResolvers<AgentMessageReceipt>()
  const abort = new AbortController()
  const calls: string[] = []
  const sends: Args<typeof methods.send>[] = []
  const f = fixture({
    [methods.create]: async (request) => { calls.push('create/' + request.initialPrompt); return gate.promise },
    [methods.cancel]: async (id) => { calls.push('cancel/' + id) },
    [methods.send]: async (...args) => {
      sends.push(args)
      calls.push(args[2]!.activeTurnBehavior + '/' + args[1])
      if (sends.length === 1) return reply.promise
      return { messageId: args[2]!.messageId }
    },
  })
  const model = createChatModel({ text: '第一句', attachments: [file] })
  t.after(model.dispose)
  await model.connect(f.api, abort.signal)
  const c = model.commands.composer
  const first = c.send()
  const state = model.getSnapshot
  return { c, state, first, gate, reply, calls, sends, abort, f }
}

test('建好前停止只交一次，等编号到了立即停，不再派出先前暂存的续句', async (t) => {
  const { c, state, first, gate, calls, f } = await starting(t)
  assert.ok(canStop(state()))
  c.setText('准备续发')
  const second = c.send('steer')
  await c.stop()
  await c.stop()
  assert.equal(state().composer.stopping, true)
  assert.equal(canStop(state()), false)
  assert.deepEqual(calls, ['create/第一句'])
  gate.resolve(running)
  await Promise.all([first, second])
  assert.deepEqual(calls, ['create/第一句', 'cancel/' + agent.id])
  assert.equal(state().composer.stopping, true)
  assert.deepEqual(state().composer.kept.map(row => [row.text, row.step, !!row.active]), [['准备续发', 'unsent', false]])
  f.feeds[0]!.snapshot(running)
  f.feeds[0]!.event({ type: 'turn_canceled', provider: 'codex', turnId: 'one', reason: 'stop' })
  await flush()
  assert.equal(state().composer.stopping, false)
  assert.equal(state().timeline.running, false)
  assert.equal(calls.length, 2)
})

test('建好前连续插话和排队保留各自的内容、附件和编号，按回执顺序只发一次', async (t) => {
  const { c, state, gate, reply, first, calls, sends } = await starting(t)
  c.setText('第二句')
  assert.ok(canSend(state()))
  const second = c.send('steer')
  c.setText('第三句')
  await c.addFiles!([new File(['abc'], file.fileName)], async () => ({ requestId: 'up', file, error: null }))
  const third = c.send('queue')
  c.setText('新草稿')
  const before = state().composer
  assert.deepEqual(before.first.map(row => row.text), ['第一句'])
  assert.deepEqual(before.kept.map(row => row.text), ['第一句', '第二句', '第三句'])
  assert.equal(before.kept.every(row => row.active), true)
  assert.deepEqual(calls, ['create/第一句'])
  gate.resolve(running)
  await flush()
  assert.deepEqual(calls, ['create/第一句', 'steer/第二句'])
  assert.deepEqual(state().composer.kept.map(row => row.text), ['第二句', '第三句'])
  reply.resolve({ messageId: sends[0]![2]!.messageId })
  await Promise.all([first, second, third])
  assert.deepEqual(calls, ['create/第一句', 'steer/第二句', 'queue/第三句'])
  assert.deepEqual(sends.map(([id, , args]) => [id, args!.attachments]), [[agent.id, []], [agent.id, [file]]])
  assert.deepEqual(sends.map(([, , args]) => args!.messageId), before.outgoing.slice(1).map(row => row.messageId))
  assert.equal(new Set(before.outgoing.map(row => row.messageId)).size, 3)
  assert.equal(state().composer.text, '新草稿')
  assert.deepEqual(state().composer.kept, [])
  assert.equal(state().composer.sending, false)
})

test('建对话失败时第一句、附件和失败原因留在对话里，停止请求不串到下次', async (t) => {
  const { c, state, first, gate, calls } = await starting(t)
  await c.stop()
  gate.reject(new Error('目录已删除'))
  await first
  assert.equal(state().session.target, null)
  const [{ text, attachments, step, reason } = {} as never] = state().composer.kept
  assert.deepEqual({ text, attachments, step, reason }, { text: '第一句', attachments: [file], step: 'failed', reason: '目录已删除' })
  assert.equal(state().composer.text, '')
  assert.equal(state().composer.stopping, false)
  assert.deepEqual(state().composer.outgoing, [])
  assert.deepEqual(calls, ['create/第一句'])
})

test('首句回执丢失，断开后迟到的成功不发送续句，三份内容都可找回', async (t) => {
  const { c, state, first, gate, calls, abort } = await starting(t)
  c.setText('下一句')
  const second = c.send('steer')
  c.setText('还在写')
  abort.abort(disconnected)
  gate.resolve(running)
  await Promise.all([first, second])
  assert.deepEqual(calls, ['create/第一句'])
  const after = state()
  assert.equal(after.session.target, null)
  assert.equal(after.composer.text, '还在写')
  assert.deepEqual(after.composer.first.map(row => row.text), ['第一句'])
  assert.deepEqual(after.composer.kept.map(row => [row.text, !!row.active]), [['第一句', false], ['下一句', false]])
  assert.deepEqual(after.composer.outgoing, [])
  assert.ok(!JSON.stringify(savedDraft(after)).includes('active'))
})
