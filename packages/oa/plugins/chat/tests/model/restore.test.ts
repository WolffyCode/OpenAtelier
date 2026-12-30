import { canSend } from '../../src/client/model/index.ts'
import { rows, kept, waiting } from './fixtures.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, providers, entry, fixture, flush, page, prompt, target } from './fixtures.ts'
import { methods } from '@openatelier/contracts-backend'

test('a restored draft keeps the catalog selection and does not send during bootstrap', async () => {
  const model = createChatModel({ text: '  draft  ', provider: 'claude' })
  const { api } = fixture()
  await model.connect(api)
  assert.equal(model.getSnapshot().choices.draft.provider, 'claude')
  assert.equal(model.getSnapshot().composer.text, '  draft  ')
  assert.equal(model.getSnapshot().session.target, null)
  assert.deepEqual(model.getSnapshot().composer.kept, [])
  await model.dispose()
})

test('catalog removal retains the explicit choice and lets the backend decide', async () => {
  const model = createChatModel({ text: 'private', provider: 'removed' })
  const { api } = fixture({ [methods.create]: async (input) => {
    assert.equal(input.config?.provider, 'removed')
    throw new Error('missing provider')
  } })
  for (let attempt = 0; attempt < 2; attempt++) {
    await model.connect(api)
    assert.equal(model.getSnapshot().choices.draft.provider, 'removed')
    assert.equal(model.getSnapshot().composer.text, 'private')
    assert.equal(canSend(model.getSnapshot()), true)
    await model.commands.composer.send()
    assert.equal(model.getSnapshot().composer.kept[0]?.reason, 'missing provider')
    assert.equal(model.getSnapshot().session.target, null)
    model.commands.composer.restoreUnsent()
  }
  model.commands.choices.setProvider('claude')
  assert.equal(canSend(model.getSnapshot()), true)
  await model.dispose()
})

test('a persisted closed session resumes its original identity only on an explicit send', async () => {
  const stored = { ...agent, status: 'closed' as const, persistence: { provider: agent.provider, sessionId: 'native-id' } }
  const f = fixture({ [methods.get]: async () => ({ agent: stored, project: null }) })
  const model = createChatModel({ target, text: 'continue' })
  await model.connect(f.api)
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
  await model.connect(f.api)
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
  await model.connect(f.api)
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
  await model.connect(stale.api)
  const pending = model.commands.choices.refreshProviders()
  const fresh = fixture()
  await model.connect(fresh.api)
  late.resolve({ ...providers, entries: [] })
  await pending
  assert.equal(model.getSnapshot().session.connection, 'oa:ready')
  assert.equal(model.getSnapshot().choices.providers, providers)
  Object.assign(fresh.handlers, { [methods.providers]: async () => { throw new Error('catalog failure') } })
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
  await created.connect(f.api)
  await created.commands.composer.send()
  const identity = { agentId: solo.id }
  assert.deepEqual(created.getSnapshot().session.target, identity)
  const restored = createChatModel({ target: identity })
  t.after(restored.dispose)
  await restored.connect(f.api)
  assert.equal(restored.getSnapshot().session.agent, solo)
  assert.equal(restored.getSnapshot().session.error, null)
  assert.deepEqual(f.feeds.map(feed => feed.agentId), [solo.id, solo.id])
})

test('别窗留下的待确认句在新句发送、重开和手动恢复后仍能找回', async (t) => {
  const f = fixture()
  const model = createChatModel({ target })
  t.after(model.dispose)
  await model.connect(f.api)
  model.reconcile({ kept: [kept('旧句')], text: '新句' }, target)
  assert.equal(model.getSnapshot().composer.sending, false)
  assert.equal(f.sends.length, 0)
  const sending = model.commands.composer.send('queue')
  assert.deepEqual(model.getSnapshot().composer.kept.map(({ text, active }) => [text, !!active]), [['旧句', false], ['新句', true]])
  await sending
  const saved = model.getSnapshot().composer
  assert.deepEqual(saved.kept, [kept('旧句')])
  const reopened = createChatModel({ target, kept: [...saved.kept] })
  t.after(reopened.dispose)
  await reopened.connect(f.api)
  reopened.commands.composer.restoreUnsent()
  assert.equal(reopened.getSnapshot().composer.text, '旧句')
  assert.deepEqual(reopened.getSnapshot().composer.kept, [])
  assert.deepEqual(f.sends.map(args => args[1]), ['新句'])
})

test('本窗还在等回执时不能把正在发送的原文放回', async (t) => {
  const f = fixture()
  const model = createChatModel({ target, text: '原文' })
  t.after(model.dispose)
  await model.connect(f.api)
  const sending = model.commands.composer.send()
  model.commands.composer.setText('新稿')
  model.commands.composer.restoreUnsent()
  assert.equal(model.getSnapshot().composer.text, '新稿')
  assert.deepEqual(model.getSnapshot().composer.kept.map(message => message.text), ['原文'])
  await sending
  assert.equal(model.getSnapshot().composer.text, '新稿')
  assert.deepEqual(model.getSnapshot().composer.kept, [])
})

test('重开时未确认和未送出两句都在，逐句取回不丢任一句', async (t) => {
  const f = fixture()
  const model = createChatModel({ target, kept: [kept('没送出', 'unsent'), kept('未确认')] })
  t.after(model.dispose)
  await model.connect(f.api)
  model.commands.composer.restoreUnsent()
  assert.equal(model.getSnapshot().composer.text, '未确认')
  assert.deepEqual(waiting(model.getSnapshot()), ['没送出'])
  await model.commands.composer.send()
  model.commands.composer.restoreUnsent()
  assert.equal(model.getSnapshot().composer.text, '没送出')
  assert.deepEqual(f.sends.map(args => args[1]), ['未确认'])
})

test('第二句丢回执又写了第三句，三句不丢，按钮、插话、排队、打断均禁发', async (t) => {
  const calls: string[] = []
  const f = fixture({ [methods.send]: async (_, text) => {
    calls.push(text)
    throw new Error('断线')
  } })
  const model = createChatModel({ target, kept: [kept('第一句')], text: '第二句' })
  t.after(model.dispose)
  await model.connect(f.api)
  const send = model.commands.composer.send()
  model.commands.composer.setText('第三句')
  await send
  const { composer } = model.getSnapshot()
  assert.equal(composer.text, '第三句')
  assert.deepEqual(waiting(model.getSnapshot()), ['第二句', '第一句'])
  assert.equal(canSend(model.getSnapshot()), false)
  for (const behavior of ['steer', 'queue', 'interrupt'] as const) await model.commands.composer.send(behavior)
  assert.deepEqual(calls, ['第二句'])
  model.commands.composer.restoreUnsent()
  assert.equal(canSend(model.getSnapshot()), true)
  assert.equal(model.getSnapshot().composer.text, '第三句\n第二句')
  assert.deepEqual(waiting(model.getSnapshot()), ['第一句'])
})
