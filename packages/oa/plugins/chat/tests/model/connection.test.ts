/** Connection attempts before a backend is available belong to the web entry. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods, publicError } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, Bootstrap } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { bootstrap, fixture, flush, prompt, target } from './fixtures.ts'

const expired = { code: 'oa:error.unauthorized', message: 'synthetic private fragment' } as const

test('a failed first handshake publishes a safe offline snapshot without replaying the draft', async () => {
  const model = createChatModel()
  model.setDraft('keep draft')
  const events: string[] = []
  model.subscribe(() => { events.push(model.getSnapshot().connection) })
  model.reportConnectionFailure(expired)
  const failed = model.getSnapshot()
  assert.deepEqual(events, ['oa:offline'])
  assert.deepEqual(failed.error, publicError(new BackendError(expired.code)))
  assert.doesNotMatch(JSON.stringify(failed), /private fragment/)
  assert.equal(failed.canSend, false)
  assert.equal(failed.canStop, false)
  assert.equal(failed.bootstrap, null)
  assert.equal(failed.target, null)
  await model.send()
  await model.refresh()
  assert.equal(model.getSnapshot(), failed)
  const f = fixture()
  await model.connect(f.backend)
  assert.equal(model.getSnapshot().connection, 'oa:ready')
  assert.equal(model.getSnapshot().error, null)
  assert.equal(model.getSnapshot().draft, 'keep draft')
  assert.equal(model.getSnapshot().canSend, true)
  assert.deepEqual(f.calls, ['bootstrap'])
  assert.equal(f.creates.length + f.sends.length, 0)
  await model.dispose()
})

test('an offline restore keeps its target and pending message for explicit verification', async () => {
  const model = createChatModel({ target, pendingMessageId: 'pending' })
  model.reportConnectionFailure({ code: 'oa:error.timeout', message: 'transport details' })
  const failed = model.getSnapshot()
  assert.equal(failed.connection, 'oa:offline')
  assert.equal(failed.error?.code, 'oa:error.timeout')
  assert.deepEqual(failed.target, target)
  assert.equal(failed.pending?.messageId, 'pending')
  assert.equal(failed.pending?.unconfirmed, true)
  await model.dispose()
})

test('a late connection failure cannot override an attached backend during bootstrap or after it is ready', async () => {
  const model = createChatModel()
  const wait = Promise.withResolvers<Bootstrap>()
  const f = fixture({ [methods.bootstrap]: () => wait.promise })
  const connecting = model.connect(f.backend)
  const initial = model.getSnapshot()
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot(), initial)
  wait.resolve(bootstrap)
  await connecting
  const ready = model.getSnapshot()
  assert.equal(ready.connection, 'oa:ready')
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

test('an expired reconnect replaces offline on the same card and preserves an unconfirmed write', async () => {
  const reply = Promise.withResolvers<AgentMessageReceipt>()
  const f = fixture({ [methods.send]: () => reply.promise })
  const old = new AbortController()
  const model = createChatModel({ target })
  const state = model.getSnapshot
  await model.connect(f.backend, old.signal)
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.live(1, prompt('earlier'))
  await flush()
  model.setDraft('submitted')
  const pending = model.send()
  model.setDraft('keep')
  old.abort()
  const lost = state()
  assert.equal(lost.pending?.unconfirmed, true)
  assert.equal(lost.error?.code, 'oa:error.unconfirmed')
  for (let i = 0; i < 2; i++) {
    model.reportConnectionFailure(expired)
    await model.refresh()
    assert.equal(state().connection, 'oa:offline')
    assert.deepEqual(state().error, publicError(new BackendError('oa:error.unauthorized')))
    assert.equal(state().pending, lost.pending)
    assert.equal(state().rows, lost.rows)
    assert.equal(state().draft, 'keep')
    assert.deepEqual(state().target, target)
  }
  reply.resolve({})
  await pending
  assert.equal(state().error?.code, expired.code)
  const fresh = fixture()
  await model.connect(fresh.backend, new AbortController().signal)
  model.reportConnectionFailure(expired)
  assert.equal(state().connection, 'oa:ready')
  assert.equal(state().error, null)
  assert.equal(state().pending, lost.pending)
  await model.send()
  assert.equal(fresh.sends.length + fresh.creates.length, 0)
  await model.dispose()
})

test('after abort a current handshake failure replaces generic offline but does not expose transport details', async () => {
  const model = createChatModel()
  const life = new AbortController()
  await model.connect(fixture().backend, life.signal)
  life.abort()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.offline')
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot().error?.message, 'Authentication required')
  assert.doesNotMatch(JSON.stringify(model.getSnapshot()), /private fragment/)
})
