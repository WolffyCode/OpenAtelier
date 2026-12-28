/** Creation, receipt loss, recovery and cancellation through the injected backend. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, AgentSnapshotPayload, CreateInput } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, bootstrap, fixture, flush, id, opened, prompt, target } from './fixtures.ts'

test('two cards create independent agents only on first submit and preserve exact prompts', async () => {
  const f = fixture()
  const a = createChatModel()
  const b = createChatModel()
  let changes = 0
  const off = a.subscribe(() => changes++)
  await Promise.all([a.connect(f.backend), b.connect(f.backend)])
  assert.deepEqual(f.calls, ['bootstrap', 'bootstrap'])
  a.setDraft(' \n ')
  await a.send()
  assert.equal(f.creates.length, 0)
  const body = '  dsh:demo 和 oa:demo\n '
  a.setProvider('claude')
  a.setDraft(body)
  b.setDraft('second')
  const before = a.getSnapshot()
  await Promise.all([a.send(), a.send()])
  assert.equal(before.draft, body)
  assert.equal(b.getSnapshot().draft, 'second')
  await b.send()
  assert.equal(f.creates.length, 2)
  const [first, second] = [f.creates[0]!, f.creates[1]!]
  assert.notEqual(first.agentId, second.agentId)
  assert.equal(new Set([first.agentId, first.clientMessageId, first.idempotencyKey]).size, 3)
  assert.equal(first.initialPrompt, body)
  assert.equal(first.provider, 'claude')
  assert.equal(second.provider, 'codex')
  assert.equal(first.workspaceId, target.workspaceId)
  assert.deepEqual(a.getSnapshot().target, { ...target, agentId: first.agentId })
  assert.equal(f.sends.length, 0)
  assert.equal(f.reads.length, 0)
  a.setProvider('codex')
  assert.equal(a.getSnapshot().provider, 'claude')
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.event({ type: 'timeline', provider: first.provider, item: prompt(first.clientMessageId, body) }, 1)
  feed.event({ type: 'turn_completed', turnId: 'one', provider: 'claude' })
  await flush()
  assert.equal(a.getSnapshot().rows.length, 1)
  assert.equal(b.getSnapshot().rows.length, 0)
  a.setDraft(body)
  await Promise.all([a.send(), a.send()])
  assert.equal(f.sends.length, 1)
  const [to, text, { messageId }] = f.sends[0]!
  assert.equal(to, first.agentId)
  assert.equal(text, body)
  assert.notEqual(messageId, first.clientMessageId)
  assert.deepEqual(a.getSnapshot().receipt, { deliveryStatus: 'queued', guidance: 'wait', messageId })
  assert.equal(a.getSnapshot().running, true)
  assert.ok(changes)
  off()
  const old = changes
  a.setDraft('next')
  assert.equal(changes, old)
  await a.dispose()
  assert.equal(feed.releases, 1)
  assert.equal(f.feeds[1]!.releases, 0)
  assert.equal(f.calls.some(call => call.startsWith('cancel')), false)
  await b.dispose()
})

test('creation captures location before acknowledgement and refresh verifies the same UUID without replay', async () => {
  const deferred = Promise.withResolvers<AgentSnapshotPayload>()
  const attempts: CreateInput[] = []
  const f = fixture({ [methods.create]: (input) => { attempts.push(input); return deferred.promise } })
  const model = createChatModel()
  await model.connect(f.backend)
  model.setDraft('first')
  const creating = model.send()
  const { target: saved, pending } = model.getSnapshot()
  assert.ok(saved && pending)
  assert.equal(saved.agentId, attempts[0]!.agentId)
  const restored = createChatModel({ target: saved, pendingMessageId: pending.messageId })
  await restored.connect({ ...f.backend, [methods.get]: async () => null })
  assert.equal(restored.getSnapshot().pending?.unconfirmed, true)
  restored.setDraft('another')
  await restored.send()
  assert.equal(attempts.length, 1)
  deferred.reject(new BackendError('oa:error.unconfirmed'))
  await creating
  await model.send()
  assert.equal(model.getSnapshot().pending?.unconfirmed, true)
  for (const card of [model, restored]) {
    await card.connect(f.backend)
    const feed = f.feeds.at(-1)!
    feed.snapshot()
    feed.live(1, prompt('not-the-id', 'first'))
    await flush()
    assert.ok(card.getSnapshot().pending)
    feed.live(2, prompt(pending.messageId))
    await flush()
    assert.equal(card.getSnapshot().pending, null)
    assert.equal(card.getSnapshot().agent?.id, saved.agentId)
    await card.dispose()
  }
  assert.equal(attempts.length, 1)
  assert.equal(f.sends.length, 0)
})

test('explicit create retry keeps one intent, changes get fresh identifiers and a new draft survives rejection', async () => {
  const attempts: CreateInput[] = []
  const f = fixture({ [methods.create]: async (input) => {
    attempts.push(input)
    throw new BackendError('oa:error.rejected')
  } })
  const model = createChatModel()
  await model.connect(f.backend)
  model.setDraft(' retry ')
  await model.send()
  assert.equal(model.getSnapshot().draft, ' retry ')
  assert.equal(model.getSnapshot().error?.code, 'oa:error.rejected')
  await model.send()
  assert.deepEqual(attempts[0], attempts[1])
  model.setDraft('changed')
  const writing = model.send()
  model.setDraft('new')
  await writing
  assert.notEqual(attempts[1]!.idempotencyKey, attempts[2]!.idempotencyKey)
  assert.equal(model.getSnapshot().draft, 'new')
})

test('losing a follow-up receipt preserves later edits and reconciles only by native message id', async () => {
  const deferred = Promise.withResolvers<AgentMessageReceipt>()
  const ids: string[] = []
  const { model, state, feeds } = await opened({
    [methods.send]: async (_agentId, _text, options) => { ids.push(options.messageId); return deferred.promise },
  })
  model.setDraft('same')
  const sending = model.send()
  model.setDraft('next')
  deferred.reject(new BackendError('oa:error.unconfirmed'))
  await sending
  assert.equal(state().pending?.unconfirmed, true)
  assert.equal(state().draft, 'next')
  await model.send()
  await model.refresh()
  const feed = feeds[1]!
  feed.snapshot()
  feed.live(1, prompt('another'))
  await flush()
  assert.equal(state().canSend, false)
  feed.live(2, prompt(ids[0]!))
  await flush()
  assert.equal(state().canSend, true)
  assert.equal(ids.length, 1)
})

test('delivery and turn completion before a lost receipt keep the finished turn', async () => {
  const deferred = Promise.withResolvers<AgentMessageReceipt>()
  const { model, feed, state } = await opened({ [methods.send]: () => deferred.promise })
  model.setDraft('same')
  const sending = model.send()
  feed.live(1, prompt(state().pending!.messageId))
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'one' })
  await flush()
  deferred.reject(new BackendError('oa:error.unconfirmed'))
  await sending
  assert.equal(state().pending, null)
  assert.equal(state().error, null)
  assert.equal(state().running, false)
})

test('stop is single-flight through the terminal event, including natural completion and a later turn', async () => {
  const { model, feed, state, calls, sends } = await opened()
  feed.event({ type: 'turn_started', turnId: 'one', provider: 'codex' })
  await flush()
  model.setDraft('later')
  await model.send()
  assert.equal(sends.length, 0)
  await Promise.all([model.stop(), model.stop()])
  await model.stop()
  assert.equal(state().stopping, true)
  assert.equal(state().running, true)
  assert.deepEqual(calls.filter(c => c.startsWith('cancel')), ['cancel/' + id])
  feed.event({ type: 'turn_completed', turnId: 'one', provider: 'codex' })
  await flush()
  assert.equal(state().turn?.type, 'turn_completed')
  assert.equal(state().canSend, true)
  await model.send()
  feed.event({ type: 'turn_started', turnId: 'two', provider: 'codex' })
  feed.event({ type: 'turn_canceled', turnId: 'one', provider: 'codex', reason: 'late' })
  await flush()
  assert.equal(state().running, true)
  await model.stop()
  feed.event({ type: 'turn_canceled', turnId: 'two', provider: 'codex', reason: 'stop' })
  await flush()
  assert.equal(state().running, false)
  assert.equal(state().turn?.type, 'turn_canceled')
  assert.equal(sends.length, 1)
})

test('unavailable providers, missing agents, mismatched instances, workspaces and agents block writes', async () => {
  const model = createChatModel({ target })
  const f = fixture()
  for (const wrong of [{ instanceId: 'other' }, { workspace: { id: 'other', cwd: '/workspace' } }]) {
    await model.connect({ ...f.backend, [methods.bootstrap]: async () => ({ ...bootstrap, ...wrong }) })
    assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
  }
  assert.equal(f.calls.length, 0)
  for (const wrong of [null, { ...agent, id: 'other' }, { ...agent, workspaceId: 'other' }, { ...agent, status: 'closed' as const }]) {
    await model.connect({ ...f.backend, [methods.get]: async () => wrong && { agent: wrong, project: null } })
    model.setDraft('saved')
    await model.send()
    assert.ok(model.getSnapshot().error)
    assert.equal(model.getSnapshot().draft, 'saved')
  }
  const blank = createChatModel()
  await blank.connect({ ...f.backend, [methods.bootstrap]: async () => ({ ...bootstrap, providers: [] }) })
  blank.setDraft('unavailable')
  await blank.send()
  assert.equal(f.feeds.length + f.creates.length + f.sends.length, 0)
})

test('late rejection cannot restore a draft the user edited and then deliberately cleared', async () => {
  const { model, state } = await opened({ [methods.send]: async () => { throw new BackendError('oa:error.rejected') } })
  model.setDraft('before')
  const sending = model.send()
  model.setDraft('new')
  model.setDraft('')
  await sending
  assert.equal(state().draft, '')
  assert.equal(state().error?.code, 'oa:error.rejected')
})

test('a mismatched create acknowledgement retains the intended target and cannot trigger a second delivery', async () => {
  const attempts: string[] = []
  const f = fixture({
    [methods.create]: async (input) => { attempts.push(input.agentId); return agent },
  })
  const model = createChatModel()
  await model.connect(f.backend)
  model.setDraft('first')
  await model.send()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
  assert.equal(model.getSnapshot().target?.agentId, attempts[0])
  assert.ok(model.getSnapshot().pending?.unconfirmed)
  model.setDraft('first')
  await model.send()
  assert.equal(attempts.length, 1)
  assert.equal(f.feeds.length + f.sends.length, 0)
})

test('abort while sending cannot turn a late reply into another send or clear a newer draft', async () => {
  const write = Promise.withResolvers<AgentMessageReceipt>()
  const f = fixture({ [methods.send]: () => write.promise })
  const model = createChatModel({ target })
  const life = new AbortController()
  await model.connect(f.backend, life.signal)
  f.feeds[0]!.snapshot()
  await flush()
  model.setDraft('first')
  const sending = model.send()
  const messageId = model.getSnapshot().pending!.messageId
  life.abort()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.unconfirmed')
  model.setDraft('draft')
  const other = fixture()
  await model.connect(other.backend)
  other.feeds[0]!.snapshot()
  await flush()
  write.resolve({ messageId })
  await sending
  await model.send()
  assert.ok(model.getSnapshot().pending?.unconfirmed)
  assert.equal(model.getSnapshot().draft, 'draft')
  assert.equal(other.sends.length + other.creates.length, 0)
  other.feeds[0]!.live(1, { type: 'user_message', text: 'first', messageId })
  await flush()
  assert.equal(model.getSnapshot().pending, null)
})

test('an unconfirmed cancel stays locked until the authoritative terminal event', async () => {
  let count = 0
  const { feed, model, state } = await opened({
    [methods.cancel]: async () => { count++; throw new BackendError('oa:error.unconfirmed') },
  })
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 't' })
  await flush()
  await model.stop()
  await model.stop()
  assert.equal(count, 1)
  assert.equal(state().stopping, true)
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 't' })
  await flush()
  assert.equal(state().stopping, false)
})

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
  const a = model.stop()
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
  await flush()
  const b = model.stop()
  first.reject(new BackendError('oa:error.rejected'))
  await a
  const during = state()
  const repeated = model.stop()
  second.resolve()
  await Promise.all([b, repeated])
  assert.equal(calls, 2)
  assert.equal(during.error, null)
  assert.equal(during.stopping, true)
  assert.equal(during.canStop, false)
})

test('reconnection preserves an unconfirmed stop only while the same turn is active', async () => {
  const f = fixture({
    [methods.get]: async () => ({ agent: active('a'), project: null }),
    [methods.cancel]: async () => { throw new BackendError('oa:error.unconfirmed') },
  })
  const model = createChatModel({ target })
  const ended = new AbortController()
  await model.connect(f.backend, ended.signal)
  f.feeds[0]!.snapshot(active('a'))
  await flush()
  await model.stop()
  ended.abort()
  for (const turn of ['a', 'b']) {
    const other = fixture({ [methods.get]: async () => ({ agent: active(turn), project: null }) })
    await model.connect(other.backend)
    other.feeds[0]!.snapshot(active(turn))
    await flush()
    await model.stop()
    const cancels = other.calls.filter(call => call === 'cancel/' + id)
    assert.equal(cancels.length, turn === 'a' ? 0 : 1)
    assert.equal(model.getSnapshot().stopping, true)
  }
})

test('a new turn start without an intervening terminal event releases only the old stop', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
  await flush()
  await model.stop()
  feed.snapshot(active('a'))
  await flush()
  assert.equal(state().canStop, false)
  feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
  await flush()
  assert.equal(state().canStop, true)
})
