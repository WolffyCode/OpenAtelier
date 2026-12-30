import { canSend, canStop, type CreateInput } from '../../src/client/model/index.ts'
import { rows, waiting } from './fixtures.ts'
/** Creation, receipt loss, recovery and cancellation through the injected backend. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, AgentSnapshotPayload } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, bootstrap, disconnected, providers, fixture, flush, id, opened, prompt, target } from './fixtures.ts'

test('two cards create independent agents only on first submit and trim only the outer whitespace', async () => {
  const f = fixture()
  const a = createChatModel()
  const b = createChatModel()
  let changes = 0
  const off = a.subscribe(() => changes++)
  await Promise.all([a.connect(f.api), b.connect(f.api)])
  assert.deepEqual(f.calls, ['bootstrap', 'bootstrap'])
  a.commands.composer.setText(' \n ')
  await a.commands.composer.send()
  assert.equal(f.creates.length, 0)
  const body = '  dsh:demo 和 oa:demo\n '
  a.commands.choices.setProvider('claude')
  a.commands.composer.setText(body)
  b.commands.composer.setText('second')
  const before = a.getSnapshot()
  await Promise.all([a.commands.composer.send(), a.commands.composer.send()])
  assert.equal(before.composer.text, body)
  assert.equal(b.getSnapshot().composer.text, 'second')
  await b.commands.composer.send()
  assert.equal(f.creates.length, 2)
  const [first, second] = [f.creates[0]!, f.creates[1]!]
  const firstId = a.getSnapshot().session.agent!.id
  assert.notEqual(firstId, b.getSnapshot().session.agent!.id)
  assert.equal(first.clientMessageId, before.composer.draftId + ':initial-message')
  assert.notEqual(first.clientMessageId, second.clientMessageId)
  assert.equal(new Set([firstId, first.clientMessageId, first.idempotencyKey]).size, 3)
  assert.equal(first.initialPrompt, body.trim())
  assert.equal(first.config!.provider, 'claude')
  assert.equal(second.config!.provider, 'codex')
  for (const request of [first, second]) {
    assert.equal(request.workspaceId, target.workspaceId)
    assert.equal(request.config?.cwd, bootstrap.workspace!.cwd)
    assert.equal(Object.hasOwn(request.config!, 'model'), false)
    assert.equal(Object.hasOwn(request.config!, 'modeId'), false)
  }
  assert.deepEqual(a.getSnapshot().session.target, { ...target, agentId: firstId })
  assert.equal(f.sends.length, 0)
  assert.equal(f.reads.length, 0)
  a.commands.choices.setProvider('codex')
  assert.equal(a.getSnapshot().choices.draft.provider, 'claude')
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.event({ type: 'timeline', provider: first.config!.provider!, item: prompt(first.clientMessageId!, body.trim()) }, 1)
  feed.event({ type: 'turn_completed', turnId: 'one', provider: 'claude' })
  await flush()
  assert.equal(rows(a.getSnapshot()).length, 1)
  assert.equal(rows(b.getSnapshot()).length, 0)
  a.commands.composer.setText(body)
  await Promise.all([a.commands.composer.send(), a.commands.composer.send()])
  assert.equal(f.sends.length, 1)
  const [to, text, options] = f.sends[0]!
  const { messageId } = options!
  assert.equal(to, firstId)
  assert.equal(text, body.trim())
  assert.notEqual(messageId, first.clientMessageId)
  assert.deepEqual(a.getSnapshot().composer.receipt, { deliveryStatus: 'queued', guidance: 'wait', messageId })
  assert.equal(a.getSnapshot().timeline.running, false)
  assert.ok(changes)
  off()
  const old = changes
  a.commands.composer.setText('next')
  assert.equal(changes, old)
  await a.dispose()
  assert.equal(feed.releases, 1)
  assert.equal(f.feeds[1]!.releases, 0)
  assert.equal(f.calls.some(call => call.startsWith('cancel')), false)
  await b.dispose()
})

test('creation leaves the draft addressable until acknowledgement and a reload retries the same intent', async () => {
  const deferred = Promise.withResolvers<AgentSnapshotPayload>()
  const attempts: CreateInput[] = []
  const f = fixture({ [methods.create]: async (input) => {
    attempts.push(input)
    return attempts.length === 1 ? deferred.promise : agent
  } })
  const model = createChatModel({ text: 'first' })
  await model.connect(f.api)
  const creating = model.commands.composer.send()
  const { session, composer } = model.getSnapshot()
  assert.equal(session.target, null)
  assert.equal(composer.sending, true)
  assert.equal(attempts[0]!.clientMessageId, composer.draftId + ':initial-message')
  deferred.reject(disconnected)
  await creating
  assert.deepEqual(waiting(model.getSnapshot()), ['first'])
  const restored = createChatModel({ draftId: composer.draftId, kept: [...model.getSnapshot().composer.kept] })
  await restored.connect(f.api)
  assert.equal(attempts.length, 1)
  await restored.commands.composer.retryInitial()
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
  assert.deepEqual(restored.getSnapshot().session.target, target)
  assert.equal(restored.getSnapshot().composer.text, '')
  assert.equal(f.sends.length, 0)
})

test('explicit create retry keeps one intent, changes get fresh identifiers and a new draft survives rejection', async () => {
  const attempts: CreateInput[] = []
  const f = fixture({ [methods.create]: async (input) => {
    attempts.push(input)
    throw new BackendError('oa:error.rejected')
  } })
  const model = createChatModel()
  await model.connect(f.api)
  model.commands.composer.setText(' retry ')
  await model.commands.composer.send()
  assert.deepEqual(waiting(model.getSnapshot()), ['retry'])
  await model.commands.composer.retryInitial()
  assert.deepEqual(attempts[0], attempts[1])
  model.commands.composer.restoreUnsent()
  model.commands.composer.setText('changed')
  const writing = model.commands.composer.send()
  model.commands.composer.setText('new')
  await writing
  assert.notEqual(attempts[1]!.idempotencyKey, attempts[2]!.idempotencyKey)
  assert.equal(model.getSnapshot().composer.text, 'new')
})

test('losing a follow-up receipt preserves later edits and never reconciles or reuses a message id', async () => {
  const deferred = Promise.withResolvers<AgentMessageReceipt>()
  const ids: string[] = []
  const { model, state, feeds } = await opened({
    [methods.send]: async (_agentId, _text, options) => {
      ids.push(options!.messageId!)
      return ids.length === 1 ? deferred.promise : { messageId: ids[1] }
    },
  })
  model.commands.composer.setText('same')
  const sending = model.commands.composer.send()
  model.commands.composer.setText('next')
  deferred.reject(disconnected)
  await sending
  assert.deepEqual(waiting(state()), ['same'])
  assert.equal(state().composer.text, 'next')
  await model.commands.composer.send()
  await model.commands.session.refresh()
  const feed = feeds[1]!
  feed.snapshot()
  feed.live(1, prompt('another'))
  await flush()
  assert.deepEqual(waiting(state()), ['same'])
  feed.live(2, prompt(ids[0]!))
  await flush()
  assert.deepEqual(waiting(state()), ['same'])
  assert.equal(ids.length, 2)
  assert.notEqual(ids[0], ids[1])
  model.commands.composer.restoreUnsent()
  assert.equal(state().composer.text, 'same')
})

test('delivery and turn completion before a lost receipt keep the finished turn', async () => {
  const deferred = Promise.withResolvers<AgentMessageReceipt>()
  let sent = ''
  const { model, feed, state } = await opened({
    [methods.send]: (_id, _text, options) => { sent = options!.messageId!; return deferred.promise },
  })
  model.commands.composer.setText('same')
  const sending = model.commands.composer.send()
  feed.live(1, prompt(sent))
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'one' })
  await flush()
  deferred.reject(disconnected)
  await sending
  assert.equal(state().composer.text, 'same')
  assert.equal(state().composer.error?.code, 'oa:error.disconnected')
  assert.equal(state().timeline.running, false)
})

test('stop is single-flight through the terminal event, including natural completion and a later turn', async () => {
  const { model, feed, state, calls, sends } = await opened()
  feed.event({ type: 'turn_started', turnId: 'one', provider: 'codex' })
  await flush()
  model.commands.composer.setText('later')
  await model.commands.composer.send()
  assert.equal(sends.length, 1)
  assert.equal(sends[0]?.[1], 'later')
  await Promise.all([model.commands.composer.stop(), model.commands.composer.stop()])
  await model.commands.composer.stop()
  assert.equal(state().composer.stopping, true)
  assert.equal(state().timeline.running, true)
  assert.deepEqual(calls.filter(c => c.startsWith('cancel')), ['cancel/' + id])
  feed.event({ type: 'turn_completed', turnId: 'one', provider: 'codex' })
  await flush()
  assert.equal(state().timeline.turn?.type, 'turn_completed')
  assert.equal(canSend(state()), false)
  await model.commands.composer.send()
  feed.event({ type: 'turn_started', turnId: 'two', provider: 'codex' })
  feed.event({ type: 'turn_canceled', turnId: 'one', provider: 'codex', reason: 'late' })
  await flush()
  assert.equal(state().timeline.running, true)
  await model.commands.composer.stop()
  feed.event({ type: 'turn_canceled', turnId: 'two', provider: 'codex', reason: 'stop' })
  await flush()
  assert.equal(state().timeline.running, false)
  assert.equal(state().timeline.turn?.type, 'turn_canceled')
  assert.equal(sends.length, 1)
})

test('unavailable providers, missing and mismatched agents block writes', async () => {
  const model = createChatModel({ target })
  const f = fixture()
  for (const wrong of [null, { ...agent, id: 'other' }]) {
    Object.assign(f.handlers, { [methods.get]: async () => wrong && { agent: wrong, project: null } })
    await model.connect(f.api)
    model.commands.composer.setText('saved')
    await model.commands.composer.send()
    assert.ok(model.getSnapshot().session.error)
    assert.equal(model.getSnapshot().composer.text, 'saved')
  }
  const blank = createChatModel()
  Object.assign(f.handlers, { [methods.providers]: async () => ({ ...providers, entries: [] }) })
  await blank.connect(f.api)
  blank.commands.composer.setText('unavailable')
  await blank.commands.composer.send()
  assert.equal(f.feeds.length + f.creates.length + f.sends.length, 0)
})

test('late rejection cannot restore a draft the user edited and then deliberately cleared', async () => {
  const { model, state } = await opened({ [methods.send]: async () => { throw new BackendError('oa:error.rejected') } })
  model.commands.composer.setText('before')
  const sending = model.commands.composer.send()
  model.commands.composer.setText('new')
  model.commands.composer.setText('')
  await sending
  assert.equal(state().composer.text, '')
  assert.equal(state().composer.error?.code, 'oa:error.rejected')
})

test('only the native create reply binds the target and cannot trigger a second creation', async () => {
  const attempts: CreateInput[] = []
  const f = fixture({ [methods.create]: async (input) => { attempts.push(input); return agent } })
  const model = createChatModel({ text: 'first' })
  await model.connect(f.api)
  await model.commands.composer.send()
  assert.equal(attempts[0]?.agentId, undefined)
  assert.deepEqual(model.getSnapshot().session.target, target)
  assert.equal(model.getSnapshot().session.agent, agent)
  await model.commands.composer.send()
  assert.equal(attempts.length, 1)
  assert.equal(f.feeds.length, 1)
  assert.equal(f.sends.length, 0)
})

test('abort while sending cannot turn a late reply into another send or clear a newer draft', async () => {
  const write = Promise.withResolvers<AgentMessageReceipt>()
  let messageId = ''
  const f = fixture({ [methods.send]: (_id, _text, options) => { messageId = options!.messageId!; return write.promise } })
  const model = createChatModel({ target })
  const life = new AbortController()
  await model.connect(f.api, life.signal)
  f.feeds[0]!.snapshot()
  await flush()
  model.commands.composer.setText('first')
  const sending = model.commands.composer.send()
  life.abort(disconnected)
  assert.equal(model.getSnapshot().composer.error?.code, 'oa:error.disconnected')
  model.commands.composer.setText('draft')
  const other = fixture()
  await model.connect(other.api)
  other.feeds[0]!.snapshot()
  await flush()
  write.resolve({ messageId })
  await sending
  assert.equal(model.getSnapshot().composer.text, 'draft')
  assert.equal(model.getSnapshot().composer.error?.code, 'oa:error.disconnected')
  assert.equal(model.getSnapshot().composer.text, 'draft')
  assert.equal(other.sends.length + other.creates.length, 0)
  other.feeds[0]!.live(1, { type: 'user_message', text: 'first', messageId })
  await flush()
  assert.equal(model.getSnapshot().composer.text, 'draft')
  await model.commands.composer.send()
  assert.equal(other.sends[0]?.[1], 'draft')
  assert.notEqual(other.sends[0]?.[2]?.messageId, messageId)
})

for (const code of ['DAEMON_REQUEST_TIMEOUT', 'DAEMON_CONNECTION_LOST']) {
  test('a native stop error allows another explicit attempt: ' + code, async () => {
    let count = 0
    const { feed, model, state } = await opened({
      [methods.cancel]: async () => { count++; throw Object.assign(new Error(code), { code }) },
    })
    feed.event({ type: 'turn_started', provider: 'codex', turnId: 't' })
    await flush()
    await model.commands.composer.stop()
    await model.commands.composer.stop()
    assert.equal(count, 2)
    assert.equal(state().composer.stopError?.code, code)
    assert.equal(state().composer.stopping, false)
    feed.event({ type: 'turn_completed', provider: 'codex', turnId: 't' })
    await flush()
    assert.equal(state().composer.stopping, false)
  })
}

function active(turnId: string): AgentSnapshotPayload {
  return { ...agent, status: 'running', activeTurn: { turnId, startedAt: null } }
}

test('a late stop rejection cannot release a later cancellation on the same observation', async () => {
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  let calls = 0
  const { model, state, feed } = await opened({ [methods.cancel]: () => ++calls === 1 ? first.promise : second.promise })
  feed.snapshot(active('a'))
  await flush()
  const a = model.commands.composer.stop()
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
  await flush()
  const b = model.commands.composer.stop()
  first.reject(new BackendError('oa:error.rejected'))
  await a
  const during = state()
  const repeated = model.commands.composer.stop()
  second.resolve()
  await Promise.all([b, repeated])
  assert.equal(calls, 2)
  assert.equal(during.composer.error, null)
  assert.equal(during.composer.stopError, null)
  assert.equal(during.composer.stopping, true)
  assert.equal(canStop(during), false)
})

test('a rejected stop allows a new request after reconnect whether the active turn changed or not', async () => {
  const f = fixture({
    [methods.get]: async () => ({ agent: active('a'), project: null }),
    [methods.cancel]: async () => { throw Object.assign(new Error('lost'), { code: 'DAEMON_CONNECTION_LOST' }) },
  })
  const model = createChatModel({ target })
  const ended = new AbortController()
  await model.connect(f.api, ended.signal)
  f.feeds[0]!.snapshot(active('a'))
  await flush()
  await model.commands.composer.stop()
  ended.abort(disconnected)
  for (const turn of ['a', 'b']) {
    const other = fixture({ [methods.get]: async () => ({ agent: active(turn), project: null }) })
    await model.connect(other.api)
    other.feeds[0]!.snapshot(active(turn))
    await flush()
    await model.commands.composer.stop()
    const cancels = other.calls.filter(call => call === 'cancel/' + id)
    assert.equal(cancels.length, 1)
    assert.equal(model.getSnapshot().composer.stopping, true)
  }
})

test('a new turn start without an intervening terminal event releases only the old stop', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
  await flush()
  await model.commands.composer.stop()
  feed.snapshot(active('a'))
  await flush()
  assert.equal(canStop(state()), false)
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
  await flush()
  assert.equal(canStop(state()), true)
})

test('续发默认显式插话，即使开轮事件还没到页面', async (t) => {
  const { model, state, sends } = await opened()
  t.after(model.dispose)
  assert.equal(state().timeline.running, false)
  model.commands.composer.setText('补充')
  await model.commands.composer.send()
  assert.equal(sends[0]?.[2]?.activeTurnBehavior, 'steer')
})

for (const behavior of ['steer', 'interrupt', 'queue'] as const) {
  test('send preserves the requested active turn behavior ' + behavior, async (t) => {
    const { model, sends } = await opened()
    t.after(model.dispose)
    model.commands.composer.setText('   当前  消息   ')
    await model.commands.composer.send(behavior)
    assert.deepEqual(sends, [[id, '当前  消息', { messageId: model.getSnapshot().composer.receipt?.messageId,
      activeTurnBehavior: behavior, attachments: [] }]])
  })
}

test('默认工作区没准备好时旧对话按自身身份打开，新对话仍等待默认工作区', async (t) => {
  const f = fixture({ [methods.bootstrap]: async () => ({ ...bootstrap, status: 'oa:connecting', workspace: null }) })
  const existing = createChatModel({ target, text: '继续' })
  const draft = createChatModel({ text: '新建' })
  t.after(existing.dispose)
  t.after(draft.dispose)
  await existing.connect(f.api)
  await draft.connect(f.api)
  assert.equal(existing.getSnapshot().session.connection, 'oa:ready')
  assert.equal(existing.getSnapshot().session.agent?.id, target.agentId)
  assert.deepEqual(f.calls, ['get', 'watch'])
  await existing.commands.composer.send()
  await draft.commands.composer.send()
  assert.equal(f.sends[0]?.[0], target.agentId)
  assert.equal(draft.getSnapshot().session.error?.code, 'oa:error.unavailable')
  assert.equal(f.creates.length, 0)
})
