import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, bootstrap, entry, fixture, flush, page, prompt, target } from './fixtures.ts'
import { methods, type Backend } from '@openatelier/contracts-backend'

test('a restored draft keeps the catalog selection and does not send during bootstrap', async () => {
  const model = createChatModel({ draft: '  draft  ', provider: 'claude' })
  const backend = { [methods.bootstrap]: async () => bootstrap } as Backend
  await model.connect(backend)
  assert.equal(model.getSnapshot().provider, 'claude')
  assert.equal(model.getSnapshot().draft, '  draft  ')
  assert.equal(model.getSnapshot().target, null)
  assert.equal(model.getSnapshot().pending, null)
  await model.dispose()
})

test('catalog removal keeps a saved draft unsendable until the user explicitly selects a provider', async () => {
  const model = createChatModel({ draft: 'private', provider: 'removed' })
  const backend = { [methods.bootstrap]: async () => bootstrap } as Backend
  for (let attempt = 0; attempt < 2; attempt++) {
    await model.connect(backend)
    assert.equal(model.getSnapshot().provider, 'removed')
    assert.equal(model.getSnapshot().draft, 'private')
    assert.equal(model.getSnapshot().canSend, false)
    await model.send()
    assert.equal(model.getSnapshot().target, null)
  }
  model.setProvider('claude')
  assert.equal(model.getSnapshot().canSend, true)
  await model.dispose()
})

test('a persisted closed session resumes its original identity only on an explicit send', async () => {
  const stored = { ...agent, status: 'closed' as const, persistence: { provider: agent.provider, sessionId: 'native-id' } }
  const f = fixture({ [methods.get]: async () => ({ agent: stored, project: null }) })
  const model = createChatModel({ target, draft: 'continue' })
  await model.connect(f.backend)
  assert.equal(f.feeds.length, 1)
  f.feeds[0]!.snapshot(stored)
  await flush()
  assert.equal(f.creates.length + f.sends.length, 0)
  assert.equal(model.getSnapshot().canSend, true)
  await model.send()
  assert.equal(f.sends[0]?.[0], agent.id)
  assert.equal(f.creates.length, 0)
  await model.dispose()
})

test('a closed agent without a native handle is read-only and retains history and draft', async () => {
  const closed = { ...agent, status: 'closed' as const, persistence: null }
  const f = fixture({
    [methods.get]: async () => ({ agent: closed, project: null }),
    [methods.fetch]: async () => page([entry(1, prompt('old'))], { agent: closed }),
  })
  const model = createChatModel({ target, draft: 'do not send' })
  await model.connect(f.backend)
  await flush()
  assert.equal(model.getSnapshot().rows.length, 1)
  assert.equal(model.getSnapshot().canSend, false)
  await model.send()
  assert.equal(model.getSnapshot().draft, 'do not send')
  assert.equal(f.feeds.length + f.creates.length + f.sends.length, 0)
  await model.dispose()
})

test('a cold catalog recovers a saved conversation without reattaching, sending or replacing its identity', async () => {
  const stored = { ...agent, status: 'closed' as const, persistence: { provider: agent.provider, sessionId: 'native-id' } }
  let calls = 0
  const f = fixture({
    [methods.get]: async () => ({ agent: stored, project: null }),
    [methods.bootstrap]: async () => ++calls === 1
      ? { ...bootstrap, providers: bootstrap.providers.map(provider => ({ ...provider, available: false })) }
      : bootstrap,
  })
  const model = createChatModel({ target, draft: 'private' })
  await model.connect(f.backend)
  f.feeds[0]!.snapshot(stored)
  await flush()
  assert.equal(model.getSnapshot().canSend, false)
  await model.refreshProviders()
  assert.equal(model.getSnapshot().canSend, true)
  assert.equal(model.getSnapshot().draft, 'private')
  assert.equal(model.getSnapshot().agent?.id, agent.id)
  assert.equal(f.feeds.length, 1)
  assert.equal(f.feeds[0]!.releases, 0)
  assert.equal(f.creates.length + f.sends.length, 0)
  await model.dispose()
})

test('a late catalog cannot update a different connection and invalid scopes are rejected', async () => {
  const model = createChatModel()
  const late = Promise.withResolvers<typeof bootstrap>()
  let count = 0
  const stale = fixture({ [methods.bootstrap]: async () => ++count === 1 ? bootstrap : late.promise })
  await model.connect(stale.backend)
  const pending = model.refreshProviders()
  const fresh = fixture()
  await model.connect(fresh.backend)
  late.resolve({ ...bootstrap, workspace: null })
  await pending
  assert.equal(model.getSnapshot().connection, 'oa:ready')
  fresh.backend[methods.bootstrap] = async () => ({ ...bootstrap, instanceId: 'foreign' })
  await model.refreshProviders()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
  await model.dispose()
})
