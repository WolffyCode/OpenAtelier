import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, type Result } from '@openatelier/contracts-backend'
import { canSend, createChatModel } from '../../src/client/model/index.ts'
import { agent, target, fixture, disconnected, flush } from './fixtures.ts'

const archived = { ...agent, archivedAt: '2026-01-01T00:00:00Z' }

test('归档会话只在显式恢复后核对快照，失败保留原话和草稿，再点才重试', async (t) => {
  const calls: string[][] = []
  let fresh = false
  const attempt = Promise.withResolvers<Result<typeof methods.restore>>()
  const f = fixture({
    [methods.get]: async () => ({ agent: fresh ? agent : archived, project: null }),
    [methods.restore]: async (...args) => {
      calls.push(args)
      if (calls.length === 1) return attempt.promise
      fresh = true
    },
  })
  const model = createChatModel({ target, text: '保留' })
  t.after(() => model.dispose())
  await model.connect(f.api)
  const state = model.getSnapshot
  assert.equal(state().session.agent?.archivedAt, archived.archivedAt)
  assert.deepEqual(calls, [])
  assert.equal(state().session.agent?.persistence, null)
  const restoring = model.commands.session.restore()
  await model.commands.session.restore()
  assert.equal(state().session.restoring, true)
  assert.deepEqual(calls, [[agent.id]])
  attempt.reject({ name: 'NativeFailure', code: 'native-denied', message: '拒绝恢复', cause: 'raw' })
  await restoring
  assert.equal(state().session.restoreError?.message, '拒绝恢复')
  assert.equal(state().session.restoreError?.code, 'native-denied')
  assert.equal(state().session.agent?.archivedAt, archived.archivedAt)
  assert.equal(state().session.restoring, false)
  await model.commands.session.restore()
  assert.deepEqual(calls, [[agent.id], [agent.id]])
  assert.equal(state().session.restoreError, null)
  assert.equal(state().session.agent?.archivedAt, undefined)
  assert.equal(state().composer.text, '保留')
  assert.equal(f.creates.length + f.sends.length, 0)
  assert.equal(f.feeds.length, 1)
})

test('重连不重提恢复，前一条连接的晚回执不能解开本次的锁', async (t) => {
  const attempts = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let count = 0
  let reads = 0
  const f = fixture({
    [methods.get]: async () => { reads++; return { agent: archived, project: null } },
    [methods.restore]: async () => attempts[count++]!.promise,
  })
  const model = createChatModel({ target })
  t.after(() => model.dispose())
  const life = new AbortController()
  await model.connect(f.api, life.signal)
  const late = model.commands.session.restore()
  life.abort(disconnected)
  await model.connect(f.api)
  assert.equal(count, 1)
  const next = model.commands.session.restore()
  attempts[0]!.resolve()
  await late
  assert.equal(reads, 2)
  assert.ok(model.getSnapshot().session.restoring)
  attempts[1]!.resolve()
  await next
  assert.equal(model.getSnapshot().session.agent?.archivedAt, archived.archivedAt)
  assert.equal(model.getSnapshot().session.restoring, false)
  assert.ok(model.getSnapshot().session.restoreError)
  assert.equal(f.sends.length, 0)
})

test('没有会话凭据也能恢复，推送先到时等回执才允许发送，不重读历史', async (t) => {
  const receipt = Promise.withResolvers<void>()
  let reads = 0
  const f = fixture({
    [methods.get]: async () => { reads++; return { agent: archived, project: null } },
    [methods.restore]: async () => receipt.promise,
  })
  const model = createChatModel({ target, text: '继续' })
  t.after(model.dispose)
  await model.connect(f.api)
  const restoring = model.commands.session.restore()
  model.receiveAgent(agent)
  assert.equal(model.getSnapshot().session.agent?.archivedAt, undefined)
  assert.equal(canSend(model.getSnapshot()), false)
  for (const behavior of ['queue', 'interrupt', 'steer'] as const) await model.commands.composer.send(behavior)
  assert.equal(f.sends.length, 0)
  receipt.resolve()
  await restoring
  assert.equal(reads, 1)
  assert.equal(f.reads.length, 0)
  assert.equal(model.getSnapshot().session.restoreError, null)
  assert.ok(canSend(model.getSnapshot()))
  await model.commands.composer.send('steer')
  assert.deepEqual(f.sends.map(([id, text]) => [id, text]), [[agent.id, '继续']])
})

test('恢复补查的旧快照不能盖掉另一窗口刚推来的归档状态', async (t) => {
  let checking = false
  const lookup = Promise.withResolvers<Result<typeof methods.get>>()
  let opened = false
  const f = fixture({
    [methods.get]: async () => {
      if (!opened) return { agent: archived, project: null }
      checking = true
      return lookup.promise
    },
    [methods.restore]: async () => { opened = true },
  })
  const model = createChatModel({ target, text: '保留' })
  t.after(model.dispose)
  await model.connect(f.api)
  const restoring = model.commands.session.restore()
  await flush()
  assert.ok(checking)
  const again = { ...archived, archivedAt: '2026-01-02T00:00:00Z' }
  model.receiveAgent(again)
  lookup.resolve({ agent, project: null })
  await restoring
  assert.equal(model.getSnapshot().session.agent?.archivedAt, again.archivedAt)
  assert.ok(model.getSnapshot().session.restoreError)
  assert.equal(canSend(model.getSnapshot()), false)
})
