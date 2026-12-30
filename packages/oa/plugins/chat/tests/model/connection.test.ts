import { canSend, canStop } from '../../src/client/model/index.ts'
import { rows, waiting } from './fixtures.ts'
/** Connection attempts before a backend is available belong to the web entry. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, Bootstrap } from '@openatelier/contracts-backend'
import { createChatModel, type PermissionResult } from '../../src/client/model/index.ts'
import { bootstrap, disconnected, fixture, flush, prompt, target } from './fixtures.ts'

const expired = { name: 'Handshake', code: 'oa:error.unauthorized', message: 'synthetic private fragment' } as const

test('a failed first handshake publishes the original offline snapshot without replaying the draft', async () => {
  const model = createChatModel()
  model.commands.composer.setText('keep draft')
  const events: string[] = []
  model.subscribe(() => { events.push(model.getSnapshot().session.connection) })
  model.reportConnectionFailure(expired)
  const failed = model.getSnapshot()
  assert.deepEqual(events, ['oa:offline'])
  assert.deepEqual(failed.session.error, expired)
  assert.match(JSON.stringify(failed), /private fragment/)
  assert.equal(canSend(failed), false)
  assert.equal(canStop(failed), false)
  assert.equal(failed.session.bootstrap, null)
  assert.equal(failed.session.target, null)
  await model.commands.composer.send()
  await model.commands.session.refresh()
  assert.equal(model.getSnapshot(), failed)
  const f = fixture()
  await model.connect(f.api)
  assert.equal(model.getSnapshot().session.connection, 'oa:ready')
  assert.equal(model.getSnapshot().session.error, null)
  assert.equal(model.getSnapshot().composer.text, 'keep draft')
  assert.equal(canSend(model.getSnapshot()), true)
  assert.deepEqual(f.calls, ['bootstrap'])
  assert.equal(f.creates.length + f.sends.length, 0)
  await model.dispose()
})

test('an offline restore keeps its target and unsent text without replay', async () => {
  const model = createChatModel({ target, text: 'pending' })
  model.reportConnectionFailure({ name: 'Timeout', code: 'oa:error.timeout', message: 'transport details' })
  const failed = model.getSnapshot()
  assert.equal(failed.session.connection, 'oa:offline')
  assert.equal(failed.session.error?.code, 'oa:error.timeout')
  assert.deepEqual(failed.session.target, target)
  assert.equal(failed.composer.text, 'pending')
  assert.equal(failed.composer.sending, false)
  await model.dispose()
})

test('a late connection failure cannot override an attached backend during bootstrap or after it is ready', async () => {
  const model = createChatModel()
  const wait = Promise.withResolvers<Bootstrap>()
  const f = fixture({ [methods.bootstrap]: () => wait.promise })
  const connecting = model.connect(f.api)
  const initial = model.getSnapshot()
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot(), initial)
  wait.resolve(bootstrap)
  await connecting
  const ready = model.getSnapshot()
  assert.equal(ready.session.connection, 'oa:ready')
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot(), ready)
  await model.dispose()
})

test('a closed card ignores the result of an earlier handshake', async () => {
  const model = createChatModel()
  const before = model.getSnapshot()
  await model.dispose()
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot(), before)
})

test('an expired reconnect replaces offline on the same card and preserves both drafts', async () => {
  const reply = Promise.withResolvers<AgentMessageReceipt>()
  const f = fixture({ [methods.send]: () => reply.promise })
  const old = new AbortController()
  const model = createChatModel({ target })
  const state = model.getSnapshot
  await model.connect(f.api, old.signal)
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.live(1, prompt('earlier'))
  await flush()
  model.commands.composer.setText('submitted')
  const pending = model.commands.composer.send()
  model.commands.composer.setText('keep')
  old.abort(disconnected)
  const lost = state()
  assert.deepEqual(waiting(lost), ['submitted'])
  assert.deepEqual(lost.composer.error, disconnected)
  for (let i = 0; i < 2; i++) {
    model.reportConnectionFailure(expired)
    await model.commands.session.refresh()
    assert.equal(state().session.connection, 'oa:offline')
    assert.deepEqual(state().session.error, expired)
    assert.deepEqual(waiting(state()), ['submitted'])
    assert.equal(rows(state()), rows(lost))
    assert.equal(state().composer.text, 'keep')
    assert.deepEqual(state().session.target, target)
  }
  reply.resolve({})
  await pending
  assert.equal(state().session.error?.code, expired.code)
  const fresh = fixture()
  await model.connect(fresh.api, new AbortController().signal)
  model.reportConnectionFailure(expired)
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(state().session.error, null)
  assert.deepEqual(waiting(state()), ['submitted'])
  await model.commands.composer.send()
  assert.equal(fresh.sends.length, 1)
  assert.equal(fresh.sends[0]?.[1], 'keep')
  assert.equal(fresh.creates.length, 0)
  await model.dispose()
})

test('after abort a current handshake failure replaces generic offline with the original transport details', async () => {
  const model = createChatModel()
  const life = new AbortController()
  await model.connect(fixture().api, life.signal)
  life.abort(disconnected)
  assert.deepEqual(model.getSnapshot().session.error, disconnected)
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot().session.error?.message, expired.message)
  assert.match(JSON.stringify(model.getSnapshot()), /private fragment/)
})

test('one channel reason reaches the connection, in-flight send and pending approval without losing fields', async (t) => {
  const send = Promise.withResolvers<AgentMessageReceipt>()
  const approve = Promise.withResolvers<PermissionResult>()
  const f = fixture({ [methods.send]: () => send.promise, [methods.respond]: () => approve.promise })
  const life = new AbortController()
  const model = createChatModel({ target, text: 'one' })
  t.after(model.dispose)
  await model.connect(f.api, life.signal)
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.event({ type: 'permission_requested', provider: 'codex', request: { id: 'ask', kind: 'plan', name: 'Plan', provider: 'codex' } })
  await flush()
  const sending = model.commands.composer.send()
  const submitting = model.commands.requests.respond('ask', { behavior: 'allow' })
  assert.equal(model.getSnapshot().composer.sending, true)
  assert.deepEqual(model.getSnapshot().requests.submitting, { ask: true })
  const error = { name: 'Error', code: 'oa:error.disconnected', message: 'lost channel', outcome: 'unknown', detail: { id: 'a' } }
  life.abort(error)
  const { session, composer, requests } = model.getSnapshot()
  assert.deepEqual(session.error, error)
  assert.equal(composer.error, session.error)
  assert.equal(requests.failures.ask, session.error)
  assert.equal(composer.text, 'one')
  assert.deepEqual(requests.submitting, {})
  assert.equal(feed.releases, 1)
  send.resolve({})
  approve.reject(new Error('late'))
  await Promise.all([sending, submitting])
  assert.equal(model.getSnapshot().composer, composer)
  assert.equal(model.getSnapshot().requests, requests)
})

test('重订阅不等发送回执，发送和批准只按各自的回执结算', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const send = Promise.withResolvers<AgentMessageReceipt>()
  const approve = Promise.withResolvers<PermissionResult>()
  const f = fixture({ [methods.send]: () => send.promise, [methods.respond]: () => approve.promise })
  const model = createChatModel({ target, text: '只发一次' })
  t.after(model.dispose)
  await model.connect(f.api)
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.live(1, prompt('earlier'))
  feed.event({ type: 'permission_requested', provider: 'codex', request: { id: 'ask', kind: 'plan', name: 'Plan', provider: 'codex' } })
  await flush()
  const failures: unknown[] = []
  const state = model.getSnapshot
  model.subscribe(() => {
    const { composer, requests } = state()
    if (composer.error || waiting(state()).length || composer.text || requests.failures.ask) failures.push({ composer, requests })
  })
  const sending = model.commands.composer.send()
  const submitting = model.commands.requests.respond('ask', { behavior: 'allow' })
  feed.next.reject(disconnected)
  await flush()
  assert.deepEqual(failures, [])
  assert.equal(state().composer.sending, true)
  assert.deepEqual(state().requests.submitting, { ask: true })
  const decision = { agentId: target.agentId, requestId: 'ask', resolution: { behavior: 'allow' as const } }
  approve.resolve(decision)
  await submitting
  assert.deepEqual(state().requests.result, decision)
  t.mock.timers.tick(1500)
  await flush()
  assert.deepEqual(f.calls, ['bootstrap', 'get', 'watch', 'fetch', 'watch'])
  assert.deepEqual(f.watches[1], { cursors: { [target.agentId]: { epoch: 'one', seq: 1 } } })
  assert.equal(feed.releases, 1)
  f.feeds[1]!.snapshot()
  send.resolve({ messageId: 'delivered', deliveryStatus: 'queued', guidance: 'wait' })
  await sending
  await flush()
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(state().composer.receipt?.messageId, 'delivered')
  assert.equal(state().composer.sending, false)
  assert.deepEqual(state().composer.kept, [])
  assert.deepEqual(failures, [])
})
