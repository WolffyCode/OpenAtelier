import { type CreateInput } from '../../src/client/model/index.ts'
import { rows } from './fixtures.ts'
/** Deployment IDs own agents and events. The native adapter owns the permission input. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { methods, parseClientFrame } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest, ProviderSnapshot } from '@openatelier/contracts-backend'
import { canSend, createChatModel, selectedProvider } from '../../src/client/model/index.ts'
import { agent, answer, providers, entry, fixture, flush, id, page, target } from './fixtures.ts'

const left = { id: 'example-left', family: 'claude', model: 'model-v1[1m]' }
const right = { id: 'example-right', family: 'codex', model: 'model-v2' }
const catalog: ProviderSnapshot = { ...providers, entries: [left, right].map(selection => ({
  provider: selection.id, status: 'ready', enabled: true, label: selection.id, source: 'custom',
})) }

function command(selection: typeof left): AgentPermissionRequest {
  return {
    id: 'ask', kind: 'tool', name: selection.family === 'claude' ? 'Bash' : 'CodexBash',
    provider: selection.family, input: { command: 'echo sample' },
  }
}

for (const selection of [left, right]) {
  const provider = selection.id
  const snapshot = { ...agent, provider, model: selection.model }
  const request = command(selection)

  test(provider + ' keeps the exact selected identity, model and family through create, approval and reload', async () => {
    const created: CreateInput[] = []
    const f = fixture({
      [methods.providers]: async () => catalog,
      [methods.create]: async (input) => {
        parseClientFrame({ type: 'oa:call', method: methods.create, requestId: 'first', args: [input] })
        created.push(input)
        return snapshot
      },
      [methods.get]: async () => ({ agent: snapshot, project: null }),
    })
    const model = createChatModel()
    const state = model.getSnapshot
    await model.connect(f.api)
    model.commands.choices.setProvider(provider)
    model.commands.choices.setProvider(selection.family)
    assert.equal(state().choices.draft.provider, provider)
    model.commands.composer.setText('first')
    await model.commands.composer.send()
    assert.equal(created.length, 1)
    assert.equal(created[0]?.config?.provider, provider)
    assert.equal(state().session.error, null)
    assert.equal(state().session.agent?.provider, provider)
    assert.equal(state().session.agent?.model, selection.model)
    assert.equal(state().choices.providers, catalog)
    assert.equal(Object.hasOwn(created[0]!, 'model'), false)
    assert.equal(Object.hasOwn(created[0]!, 'modeId'), false)
    const location = state().session.target!
    const feed = f.feeds[0]!
    feed.snapshot()
    feed.event({ type: 'turn_started', turnId: 't', provider })
    feed.event({ type: 'timeline', item: answer('start'), turnId: 't', provider }, 1)
    feed.event({ type: 'permission_requested', provider, request })
    await flush()
    assert.equal(rows(state())[0]?.provider, provider)
    assert.deepEqual(state().requests.pending, [request])
    assert.equal(state().requests.pending[0], request)
    const resolution = { behavior: 'allow' } as const
    const pending = model.commands.requests.respond(request.id, resolution)
    feed.event({ type: 'turn_completed', provider, turnId: 't' })
    feed.event({ type: 'permission_resolved', provider, requestId: request.id, resolution })
    await pending
    await flush()
    assert.deepEqual(f.decisions, [[location.agentId, request.id, resolution]])
    assert.equal(state().requests.result?.requestId, request.id)
    model.commands.composer.setText('again')
    await model.commands.composer.send()
    assert.equal(f.sends[0]?.[0], location.agentId)
    await model.dispose()
    const restored = createChatModel({ target: location })
    await restored.connect(f.api)
    assert.equal(restored.getSnapshot().session.agent?.provider, provider)
    assert.equal(restored.getSnapshot().session.agent?.model, selection.model)
    assert.equal(created.length, 1)
    await restored.dispose()
  })

  test(provider + ' retains every native request and answers once per ID in recovered snapshots', async () => {
    const requests = [
      request, { ...request, id: 'outer', provider }, { ...command(selection === left ? right : left), id: 'other' },
      { ...request, id: 'duplicate' }, { ...request, id: 'duplicate' },
      { ...request, id: 'unknown', input: { command: 'echo sample', extra: true } },
    ]
    const f = fixture({
      [methods.providers]: async () => catalog,
      [methods.get]: async () => ({ agent: { ...snapshot, pendingPermissions: requests }, project: null }),
      [methods.fetch]: async () => page([{ ...entry(1, answer('ok')), provider }]),
    })
    const model = createChatModel({ target })
    await model.connect(f.api)
    assert.equal(model.getSnapshot().session.error, null)
    f.feeds[0]!.snapshot({ ...snapshot, pendingPermissions: requests })
    await flush()
    assert.equal(rows(model.getSnapshot())[0]?.provider, provider)
    assert.deepEqual(model.getSnapshot().requests.pending, requests)
    for (const item of requests) await model.commands.requests.respond(item.id, { behavior: 'deny' })
    assert.deepEqual(f.decisions, [...new Set(requests.map(item => item.id))].map(key => [id, key, { behavior: 'deny' }]))
    await model.dispose()
  })
}

test('a recovered agent keeps its exact provider and model even outside the current catalog', async () => {
  for (const mismatch of [
    { provider: left.family, model: left.model }, { provider: left.id, model: 'model-v1' },
    { provider: left.id, model: null }, { provider: 'unlisted', model: left.model },
  ]) {
    const f = fixture({
      [methods.providers]: async () => catalog,
      [methods.get]: async () => ({ agent: { ...agent, ...mismatch }, project: null }),
    })
    const model = createChatModel({ target })
    await model.connect(f.api)
    assert.equal(model.getSnapshot().session.error, null)
    assert.deepEqual(model.getSnapshot().session.agent, { ...agent, ...mismatch })
    assert.equal(f.feeds.length, 1)
    await model.dispose()
  }
})

for (const source of ['stream', 'history', 'snapshot'] as const) {
  test('the provider in ' + source + ' is taken directly from the native event', async () => {
    const f = fixture({
      [methods.fetch]: async () => source === 'history'
        ? page([{ ...entry(1, answer('foreign')), provider: 'claude' }]) : page(),
    })
    const model = createChatModel({ target })
    await model.connect(f.api)
    const feed = f.feeds[0]!
    feed.snapshot(source === 'snapshot' ? { ...agent, provider: 'claude' } : agent)
    if (source === 'stream') feed.event({ type: 'permission_requested', provider: 'claude', request: command(right) })
    await flush()
    const state = model.getSnapshot()
    assert.equal(state.session.error, null)
    assert.equal(state.session.agent?.provider, source === 'snapshot' ? 'claude' : 'codex')
    assert.deepEqual(state.requests.pending, source === 'stream' ? [command(right)] : [])
    assert.deepEqual(rows(state).map(row => row.item), source === 'history' ? [answer('foreign')] : [])
    assert.equal(feed.releases, 0)
    await model.dispose()
  })
}

test('a foreign agent ID cannot initiate a follow-up read or advance the saved cursor', async () => {
  let reads = 0
  const f = fixture({ [methods.fetch]: async () => {
    reads++
    return page([{ ...entry(1, answer('foreign')), provider: 'claude' }], { agentId: 'different', hasNewer: true })
  } })
  const model = createChatModel({ target })
  await model.connect(f.api)
  f.feeds[0]!.snapshot()
  await flush()
  assert.equal(model.getSnapshot().timeline.error?.code, 'oa:error.forbidden')
  assert.equal(model.getSnapshot().timeline.cursor, null)
  assert.equal(reads, 1)
  await model.dispose()
})

test('the returned model takes precedence over the catalog and cannot trigger a fallback create', async () => {
  let count = 0
  const f = fixture({
    [methods.providers]: async () => catalog,
    [methods.create]: async (input) => {
      count++
      return { ...agent, provider: input.config!.provider, model: 'model-v1' }
    },
  })
  const model = createChatModel()
  await model.connect(f.api)
  model.commands.composer.setText('first')
  await model.commands.composer.send()
  assert.equal(model.getSnapshot().session.error, null)
  assert.equal(model.getSnapshot().session.agent?.model, 'model-v1')
  model.commands.composer.setText('try again')
  await model.commands.composer.send()
  assert.equal(count, 1)
  assert.deepEqual([f.feeds.length, f.sends.length], [1, 1])
  await model.dispose()
})

test('the first available provider is used but not recorded as the choice of the user until something is sent', async () => {
  let entries = catalog.entries
  const f = fixture({
    [methods.providers]: async () => ({ ...catalog, entries }),
    [methods.create]: async (input) => {
      f.creates.push(input)
      throw new Error('no receipt')
    },
  })
  const model = createChatModel()
  const chosen: unknown[] = []
  model.subscribe(() => { chosen.push(model.getSnapshot().choices.draft.provider) })
  await model.connect(f.api)
  assert.deepEqual(new Set(chosen), new Set([undefined]))
  assert.equal(selectedProvider(model.getSnapshot().choices), left.id)
  // A draft from another window that names no provider leaves this one able to send.
  model.reconcile({ text: 'first' })
  assert.equal(canSend(model.getSnapshot()), true)
  await model.commands.composer.send()
  assert.equal(model.getSnapshot().choices.draft.provider, left.id)
  entries = entries.toReversed()
  await model.commands.choices.refreshProviders()
  await model.commands.composer.retryInitial()
  assert.equal(f.creates.length, 2)
  assert.deepEqual(f.creates.map(request => request.config?.provider), [left.id, left.id])
  assert.equal(f.creates[0]!.idempotencyKey, f.creates[1]!.idempotencyKey)
  await model.dispose()
})

test('an unavailable derived selection cannot send or silently switch to its base family', async () => {
  const f = fixture({ [methods.providers]: async () => ({
    ...catalog, entries: catalog.entries.map(entry => ({ ...entry, enabled: false })),
  }) })
  const model = createChatModel()
  await model.connect(f.api)
  model.commands.choices.setProvider(left.id)
  model.commands.choices.setProvider(left.family)
  model.commands.composer.setText('keep')
  await model.commands.composer.send()
  assert.equal(model.getSnapshot().choices.draft.provider, undefined)
  assert.equal(model.getSnapshot().composer.text, 'keep')
  assert.equal(f.creates.length, 0)
  await model.dispose()
})

for (const selection of [left, right]) {
  test(selection.id + ' keeps the attached native agent even if its model changed between pages', async (t) => {
    let reads = 0
    const provider = selection.id
    const selected = { ...agent, provider, model: selection.model }
    const f = fixture({
      [methods.providers]: async () => catalog,
      [methods.get]: async () => ({ agent: selected, project: null }),
      [methods.fetch]: async () => page([{ ...entry(++reads, answer('foreign')), provider }], {
        direction: reads === 1 ? 'tail' : 'after', agent: { ...selected, model: 'different' }, hasNewer: reads === 1,
      }),
    })
    const model = createChatModel({ target })
    t.after(model.dispose)
    await model.connect(f.api)
    f.feeds[0]!.snapshot(selected)
    await flush()
    const state = model.getSnapshot()
    assert.equal(state.session.error, null)
    assert.equal(reads, 2)
    assert.deepEqual(state.timeline.cursor, { epoch: 'one', seq: 2 })
    assert.deepEqual(rows(state).map(row => row.item), [answer('foreignforeign')])
    assert.equal(state.timeline.pages[0]?.agent?.model, 'different')
    assert.equal(f.feeds[0]!.releases, 0)
  })
}
