import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, PluginFeed, type QueueSnapshot } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, disconnected, fixture, flush, id, opened, target } from './fixtures.ts'

type Row = NonNullable<QueueSnapshot['data']>['items'][number]
const row: Row = { id: 'one', seq: 1, text: '原文', enqueuedAt: '2026-01-01T00:00:00Z',
  state: 'queued', held: true, sender: { kind: 'user' } }
const other = { ...row, id: 'two', seq: 2 }
function snapshot(...items: Row[]): QueueSnapshot {
  return { status: 'ready', data: { items, byId: new Map(items.map(item => [item.id, item])), meta: { held: true } },
    hasOlder: false, loadingOlder: false, error: null, pending: new Set() }
}

test('同一队列从读错到重试和暂停，刷新与重复快照不重订，关闭释放', async () => {
  const calls: string[] = []
  const feed = new PluginFeed<QueueSnapshot>(() => calls.push('release'))
  const f = await opened({
    [methods.watchQueue](target) { calls.push('watch ' + target); return feed },
    async [methods.retryQueue](target) { calls.push('retry ' + target) },
  })
  const error = new Error('未能读取')
  feed.push({ ...snapshot(), status: 'error', data: null, error })
  await flush()
  assert.equal(f.state().composer.queue?.error, error)
  await f.model.commands.composer.retryQueue!()
  feed.push(snapshot(row))
  f.feed.snapshot(agent)
  await flush()
  assert.equal(f.state().composer.queue?.data?.meta.held, true)
  assert.deepEqual(f.state().composer.queue?.data?.items, [row])
  await f.model.commands.session.refresh()
  await f.model.dispose()
  assert.deepEqual(calls, ['watch ' + id, 'retry ' + id, 'release'])
})

test('撤回编辑等待确认，只锁本行，取消失败回滚，另一个 agent 和派发中都不可编辑', async (t) => {
  const feed = new PluginFeed<QueueSnapshot>(() => {})
  const ack = Promise.withResolvers<void>()
  const calls: string[] = []
  const picture = { type: 'uploaded_file', id: 'u', fileName: '中.png', path: '/uploads/u', mimeType: 'image/png', size: 23, role: 'image' } as const
  const f = await opened({
    [methods.watchQueue]: () => feed,
    async [methods.withdrawQueued](target, message) {
      assert.equal(target, id)
      calls.push(message)
      if (message === 'two') throw new Error('没撤下来')
      await ack.promise
      return { withdrawn: true, item: { ...row, text: '原文回包', attachments: [picture] } }
    },
  })
  t.after(f.model.dispose)
  const fromAgent: Row = { ...row, id: 'three', sender: { kind: 'agent_message', agentId: 'other' } }
  const running: Row = { ...row, id: 'four', state: 'dispatching' }
  feed.push(snapshot(row, other, fromAgent, running))
  await flush()
  const c = f.model.commands.composer
  await c.editQueued!('three')
  await c.editQueued!('four')
  const edit = c.editQueued!('one')
  await c.removeQueued!('one')
  assert.deepEqual([...f.state().composer.queue!.pending], ['one'])
  const removed = c.removeQueued!('two')
  assert.ok(!f.state().composer.queue?.data?.byId.has('two'))
  await removed
  assert.ok(f.state().composer.queue?.data?.byId.has('two'))
  assert.equal(f.state().composer.queueError?.message, '没撤下来')
  assert.equal(f.state().composer.text, '')
  ack.resolve()
  await edit
  assert.equal(f.state().composer.text, '原文回包')
  assert.deepEqual(f.state().composer.attachments.map(a => a.attachment), [picture])
  assert.deepEqual(f.state().composer.queue?.data?.items, [other, fromAgent, running])
  assert.deepEqual(calls, ['one', 'two'])
})

test('抢发时撤回不回填，提前发只按 promoted 与 dispatchedIds 判接纳，剩余次序跟推送', async (t) => {
  const feed = new PluginFeed<QueueSnapshot>(() => {})
  const receipts = [[], [other.id]]
  const f = await opened({
    [methods.watchQueue]: () => feed,
    [methods.withdrawQueued]: async () => ({ withdrawn: false, reason: 'already_dispatching' }),
    async [methods.promoteQueued](...args) {
      assert.deepEqual(args, [id, other.id, 'steer'])
      return { promoted: true, dispatchedIds: receipts.shift()! }
    },
  })
  t.after(f.model.dispose)
  feed.push(snapshot(row, other))
  await flush()
  const c = f.model.commands.composer
  c.setText('新稿')
  await c.editQueued!(row.id)
  assert.equal(f.state().composer.text, '新稿')
  assert.ok(f.state().composer.queueError)
  assert.equal(await c.sendQueuedNow!(other.id), false)
  assert.equal(await c.sendQueuedNow!(other.id), true)
  feed.push(snapshot(row))
  await flush()
  assert.deepEqual(f.state().composer.queue?.data?.items, [row])
  assert.equal(f.sends.length, 0)
})

const archived = { ...agent, archivedAt: agent.updatedAt }

function subscriptions() {
  const feeds: PluginFeed<QueueSnapshot>[] = []
  const released: number[] = []
  function watch(agentId: string) {
    assert.equal(agentId, id)
    const index = feeds.length
    const feed = new PluginFeed<QueueSnapshot>(() => released.push(index))
    feeds.push(feed)
    return feed
  }
  return { feeds, released, watch }
}

test('别处归档释放旧队列，恢复推送先到也等回执才接新队列、允许派发', async (t) => {
  const { watch, feeds, released } = subscriptions()
  const receipt = Promise.withResolvers<void>()
  const promoted: string[] = []
  const f = await opened({
    [methods.watchQueue]: watch,
    [methods.restore]: async () => receipt.promise,
    async [methods.promoteQueued](_, message) {
      promoted.push(message)
      return { promoted: true, dispatchedIds: [message] }
    },
  })
  t.after(f.model.dispose)
  feeds[0]!.push(snapshot(row))
  await flush()
  f.model.receiveAgent(archived)
  assert.deepEqual(released, [0])
  assert.equal(f.state().composer.queue, null)
  const restoring = f.model.commands.session.restore()
  f.model.receiveAgent(agent)
  const send = f.model.commands.composer.sendQueuedNow!
  assert.equal(await send(row.id), false)
  assert.deepEqual(promoted, [])
  assert.equal(feeds.length, 1)
  receipt.resolve()
  await restoring
  f.model.receiveAgent(agent)
  assert.equal(feeds.length, 2)
  feeds[1]!.push(snapshot(row))
  await flush()
  assert.equal(await send(row.id), true)
  assert.deepEqual(promoted, [row.id])
})

test('打开归档和恢复失败都不订阅，恢复后能立即排队并派发', async (t) => {
  const { watch, feeds } = subscriptions()
  let restored = false
  let attempts = 0
  const dispatched: string[] = []
  const f = fixture({
    [methods.watchQueue]: watch,
    [methods.get]: async () => ({ agent: restored ? agent : archived, project: null }),
    [methods.restore]: async () => {
      if (++attempts === 1) throw new Error('恢复被拒绝')
      restored = true
    },
    async [methods.promoteQueued](agentId, messageId, behavior) {
      assert.deepEqual([agentId, behavior], [id, 'steer'])
      dispatched.push(messageId)
      return { promoted: true, dispatchedIds: [messageId] }
    },
  })
  const model = createChatModel({ target, text: '下一句' })
  t.after(model.dispose)
  await model.connect(f.api)
  f.feeds[0]!.snapshot(archived)
  await flush()
  await model.commands.composer.retryQueue!()
  assert.equal(feeds.length, 0)
  await model.commands.session.restore()
  assert.equal(model.getSnapshot().session.restoreError?.message, '恢复被拒绝')
  assert.ok(model.getSnapshot().session.agent?.archivedAt)
  assert.equal(feeds.length, 0)
  await model.commands.session.restore()
  assert.equal(feeds.length, 1)
  await model.commands.composer.send('queue')
  assert.deepEqual(f.sends.map(([to, text, options]) => [to, text, options?.activeTurnBehavior]), [[id, '下一句', 'queue']])
  const messageId = f.sends[0]![2]!.messageId!
  feeds[0]!.push(snapshot({ ...row, id: messageId, text: '下一句' }))
  await flush()
  assert.equal(model.getSnapshot().composer.queue?.data?.items[0]?.text, '下一句')
  assert.equal(await model.commands.composer.sendQueuedNow!(messageId), true)
  assert.deepEqual(dispatched, [messageId])
  feeds[0]!.push(snapshot())
  await flush()
  assert.deepEqual(model.getSnapshot().composer.queue?.data?.items, [])
})

test('断线期间别处归档，两窗恢复各订一次，重新连接只换自己的队列', async (t) => {
  let current: typeof agent = agent
  function windowModel() {
    const observer = subscriptions()
    const f = fixture({
      [methods.watchQueue]: observer.watch,
      [methods.get]: async () => ({ agent: current, project: null }),
      [methods.restore]: async () => { current = agent },
    })
    const model = createChatModel({ target })
    t.after(model.dispose)
    return { ...observer, api: f.api, model, state: model.getSnapshot }
  }
  const a = windowModel()
  const b = windowModel()
  const life = new AbortController()
  await a.model.connect(a.api, life.signal)
  await b.model.connect(b.api)
  life.abort(disconnected)
  current = archived
  b.feeds[0]!.push({ ...snapshot(), status: 'error', data: null, error: new Error('Agent is archived') })
  await flush()
  b.model.receiveAgent(current)
  await a.model.connect(a.api)
  for (const w of [a, b]) {
    assert.deepEqual(w.released, [0])
    assert.equal(w.feeds.length, 1)
    assert.equal(w.state().composer.queue, null)
  }
  await a.model.commands.session.restore()
  b.model.receiveAgent(current)
  for (const w of [a, b]) {
    w.model.receiveAgent(current)
    assert.equal(w.feeds.length, 2)
    w.feeds[1]!.push(snapshot(row))
  }
  await flush()
  await a.model.connect(a.api)
  assert.deepEqual(a.released, [0, 1])
  assert.equal(a.feeds.length, 3)
  assert.deepEqual(b.released, [0])
  assert.equal(b.feeds.length, 2)
  a.feeds[2]!.push(snapshot(row))
  await flush()
  for (const w of [a, b]) {
    assert.equal(w.state().composer.queue?.status, 'ready')
    assert.equal(w.state().composer.queue?.error, null)
    assert.equal(w.state().composer.queueError, null)
    assert.deepEqual(w.state().composer.queue?.data?.items, [row])
  }
})
