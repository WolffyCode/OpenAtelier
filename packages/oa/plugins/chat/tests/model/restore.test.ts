import { canSend } from '../../src/client/model/index.ts'
import { rows } from './fixtures.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, providers, entry, fixture, flush, page, prompt, target } from './fixtures.ts'
import { methods } from '@openatelier/contracts-backend'

test('a restored draft keeps the catalog selection and does not send during bootstrap', async () => {
  const model = createChatModel({ text: '  draft  ', provider: 'claude' })
  const { backend } = fixture()
  await model.connect(backend)
  assert.equal(model.getSnapshot().choices.draft.provider, 'claude')
  assert.equal(model.getSnapshot().composer.text, '  draft  ')
  assert.equal(model.getSnapshot().session.target, null)
  assert.equal(model.getSnapshot().composer.unsent, null)
  await model.dispose()
})

test('catalog removal retains the explicit choice and lets the backend decide', async () => {
  const model = createChatModel({ text: 'private', provider: 'removed' })
  const { backend } = fixture({ [methods.create]: async (input) => {
    assert.equal(input.provider, 'removed')
    throw new Error('missing provider')
  } })
  for (let attempt = 0; attempt < 2; attempt++) {
    await model.connect(backend)
    assert.equal(model.getSnapshot().choices.draft.provider, 'removed')
    assert.equal(model.getSnapshot().composer.text, 'private')
    assert.equal(canSend(model.getSnapshot()), true)
    await model.commands.composer.send()
    assert.equal(model.getSnapshot().composer.error?.message, 'missing provider')
    assert.equal(model.getSnapshot().session.target, null)
  }
  model.commands.choices.setProvider('claude')
  assert.equal(canSend(model.getSnapshot()), true)
  await model.dispose()
})

test('a persisted closed session resumes its original identity only on an explicit send', async () => {
  const stored = { ...agent, status: 'closed' as const, persistence: { provider: agent.provider, sessionId: 'native-id' } }
  const f = fixture({ [methods.get]: async () => ({ agent: stored, project: null }) })
  const model = createChatModel({ target, text: 'continue' })
  await model.connect(f.backend)
  assert.equal(f.feeds.length, 1)
  f.feeds[0]!.snapshot(stored)
  await flush()
  assert.equal(f.creates.length + f.sends.length, 0)
  assert.equal(canSend(model.getSnapshot()), true)
  await model.commands.composer.send()
  assert.equal(f.sends[0]?.[0], agent.id)
  assert.equal(f.creates.length, 0)
  await model.dispose()
})

test('a closed agent without a native handle keeps its history and asks the backend to continue', async () => {
  const closed = { ...agent, status: 'closed' as const, persistence: null }
  const f = fixture({
    [methods.get]: async () => ({ agent: closed, project: null }),
    [methods.fetch]: async () => page([entry(1, prompt('old'))], { agent: closed }),
  })
  const model = createChatModel({ target, text: 'do not send' })
  await model.connect(f.backend)
  f.feeds[0]!.snapshot(closed)
  await flush()
  assert.equal(rows(model.getSnapshot()).length, 1)
  assert.equal(canSend(model.getSnapshot()), true)
  await model.commands.composer.send()
  assert.equal(model.getSnapshot().composer.text, '')
  assert.equal(f.sends[0]?.[1], 'do not send')
  assert.deepEqual([f.feeds.length, f.creates.length, f.sends.length], [1, 0, 1])
  await model.dispose()
})

test('a cold catalog recovers a saved conversation without reattaching, sending or replacing its identity', async () => {
  const stored = { ...agent, status: 'closed' as const, persistence: { provider: agent.provider, sessionId: 'native-id' } }
  let calls = 0
  const f = fixture({
    [methods.get]: async () => ({ agent: stored, project: null }),
    [methods.providers]: async () => ++calls === 1 ? { ...providers, entries: [] } : providers,
  })
  const model = createChatModel({ target, text: 'private' })
  await model.connect(f.backend)
  f.feeds[0]!.snapshot(stored)
  await flush()
  assert.equal(canSend(model.getSnapshot()), true)
  assert.deepEqual(model.getSnapshot().choices.providers?.entries, [])
  await model.commands.choices.refreshProviders()
  assert.equal(model.getSnapshot().choices.providers, providers)
  assert.equal(canSend(model.getSnapshot()), true)
  assert.equal(model.getSnapshot().composer.text, 'private')
  assert.equal(model.getSnapshot().session.agent?.id, agent.id)
  assert.equal(f.feeds.length, 1)
  assert.equal(f.feeds[0]!.releases, 0)
  assert.equal(f.creates.length + f.sends.length, 0)
  await model.dispose()
})

test('a late catalog cannot update a different connection and a catalog error keeps the valid snapshot', async () => {
  const model = createChatModel()
  const late = Promise.withResolvers<typeof providers>()
  let count = 0
  const stale = fixture({ [methods.providers]: async () => ++count === 1 ? providers : late.promise })
  await model.connect(stale.backend)
  const pending = model.commands.choices.refreshProviders()
  const fresh = fixture()
  await model.connect(fresh.backend)
  late.resolve({ ...providers, entries: [] })
  await pending
  assert.equal(model.getSnapshot().session.connection, 'oa:ready')
  assert.equal(model.getSnapshot().choices.providers, providers)
  Object.assign(fresh.backend, { [methods.providers]: async () => { throw new Error('catalog failure') } })
  await model.commands.choices.refreshProviders()
  assert.equal(model.getSnapshot().choices.error?.message, 'catalog failure')
  assert.equal(model.getSnapshot().choices.providers, providers)
  await model.dispose()
})

test('a workspace-less native reply remains workspace-less through creation and reload', async (t) => {
  const { workspaceId, ...solo } = agent
  const f = fixture({ [methods.create]: async () => solo, [methods.get]: async () => ({ agent: solo, project: null }) })
  const created = createChatModel({ text: 'first' })
  t.after(created.dispose)
  await created.connect(f.backend)
  await created.commands.composer.send()
  const identity = { agentId: solo.id, instanceId: target.instanceId }
  assert.deepEqual(created.getSnapshot().session.target, identity)
  const restored = createChatModel({ target: identity })
  t.after(restored.dispose)
  await restored.connect(f.backend)
  assert.equal(restored.getSnapshot().session.agent, solo)
  assert.equal(restored.getSnapshot().session.error, null)
  assert.deepEqual(f.feeds.map(feed => feed.agentId), [solo.id, solo.id])
})
