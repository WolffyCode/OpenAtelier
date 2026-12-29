import { canSend, canStop } from '../../src/client/model/index.ts'
import { rows } from './fixtures.ts'
/** Connection attempts before a backend is available belong to the web entry. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import type { AgentMessageReceipt, Bootstrap } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { bootstrap, fixture, flush, prompt, target } from './fixtures.ts'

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
  await model.connect(f.backend)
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
  const connecting = model.connect(f.backend)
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
  await model.connect(f.backend, old.signal)
  const feed = f.feeds[0]!
  feed.snapshot()
  feed.live(1, prompt('earlier'))
  await flush()
  model.commands.composer.setText('submitted')
  const pending = model.commands.composer.send()
  model.commands.composer.setText('keep')
  old.abort()
  const lost = state()
  assert.equal(lost.composer.unsent, 'submitted')
  assert.equal(lost.composer.error?.code, 'oa:error.unconfirmed')
  for (let i = 0; i < 2; i++) {
    model.reportConnectionFailure(expired)
    await model.commands.session.refresh()
    assert.equal(state().session.connection, 'oa:offline')
    assert.deepEqual(state().session.error, expired)
    assert.equal(state().composer.unsent, lost.composer.unsent)
    assert.equal(rows(state()), rows(lost))
    assert.equal(state().composer.text, 'keep')
    assert.deepEqual(state().session.target, target)
  }
  reply.resolve({})
  await pending
  assert.equal(state().session.error?.code, expired.code)
  const fresh = fixture()
  await model.connect(fresh.backend, new AbortController().signal)
  model.reportConnectionFailure(expired)
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(state().session.error, null)
  assert.equal(state().composer.unsent, lost.composer.unsent)
  await model.commands.composer.send()
  assert.equal(fresh.sends.length, 1)
  assert.equal(fresh.sends[0]?.[1], 'keep')
  assert.equal(fresh.creates.length, 0)
  await model.dispose()
})

test('after abort a current handshake failure replaces generic offline with the original transport details', async () => {
  const model = createChatModel()
  const life = new AbortController()
  await model.connect(fixture().backend, life.signal)
  life.abort()
  assert.equal(model.getSnapshot().session.error?.code, 'oa:error.offline')
  model.reportConnectionFailure(expired)
  assert.equal(model.getSnapshot().session.error?.message, expired.message)
  assert.match(JSON.stringify(model.getSnapshot()), /private fragment/)
})
