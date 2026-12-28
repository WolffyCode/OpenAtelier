/** Connection attempts before a backend is available belong to the web entry. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods, publicError } from '@openatelier/contracts-backend'
import type { Bootstrap } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { bootstrap, fixture, target } from './fixtures.ts'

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
