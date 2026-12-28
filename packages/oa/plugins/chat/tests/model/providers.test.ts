/** Deployment IDs own agents and events. The native adapter owns the permission input. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { methods, parseBootstrap, parseClientFrame } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest, CreateInput, ProviderSummary } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, answer, bootstrap, entry, fixture, flush, id, page, target } from './fixtures.ts'

const left: ProviderSummary = { id: 'example-left', family: 'claude', model: 'model-v1[1m]', available: true }
const right: ProviderSummary = { id: 'example-right', family: 'codex', model: 'model-v2', available: true }
const catalog = parseBootstrap({ ...bootstrap, providers: [left, right] })

function command(selection: ProviderSummary): AgentPermissionRequest {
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
      [methods.bootstrap]: async () => catalog,
      [methods.create]: async (input) => {
        parseClientFrame({ type: 'oa:call', method: methods.create, requestId: 'first', args: [input] })
        created.push(input)
        return { ...snapshot, id: input.agentId }
      },
      [methods.get]: async ({ agentId }) => ({ agent: { ...snapshot, id: agentId }, project: null }),
    })
    const model = createChatModel()
    const state = model.getSnapshot
    await model.connect(f.backend)
    model.setProvider(provider)
    model.setProvider(selection.family)
    assert.equal(state().provider, provider)
    model.setDraft('first')
    await model.send()
    assert.equal(created.length, 1)
    assert.equal(created[0]?.provider, provider)
    assert.equal(state().error, null)
    assert.equal(state().agent?.provider, provider)
    assert.equal(state().agent?.model, selection.model)
    assert.deepEqual(state().bootstrap?.providers.find(p => p.id === provider), selection)
    const location = state().target!
    const feed = f.feeds[0]!
    feed.snapshot()
    feed.event({ type: 'turn_started', turnId: 't', provider })
    feed.event({ type: 'timeline', item: answer('start'), turnId: 't', provider }, 1)
    feed.event({ type: 'permission_requested', provider, request })
    await flush()
    assert.equal(state().rows[0]?.provider, provider)
    assert.equal(state().permissions[0]?.supported, true)
    assert.equal(state().permissions[0]?.request, request)
    const resolution = { behavior: 'allow' } as const
    const pending = model.respond(request.id, resolution)
    feed.event({ type: 'turn_completed', provider, turnId: 't' })
    feed.event({ type: 'permission_resolved', provider, requestId: request.id, resolution })
    await pending
    await flush()
    assert.deepEqual(f.decisions, [[location.agentId, request.id, resolution]])
    assert.equal(state().permissionResult?.requestId, request.id)
    model.setDraft('again')
    await model.send()
    assert.equal(f.sends[0]?.[0], location.agentId)
    await model.dispose()
    const restored = createChatModel({ target: location })
    await restored.connect(f.backend)
    assert.equal(restored.getSnapshot().provider, provider)
    assert.equal(restored.getSnapshot().agent?.model, selection.model)
    assert.equal(created.length, 1)
    await restored.dispose()
  })

  test(provider + ' permits only one matching native request, including in recovered snapshots', async () => {
    const requests = [
      request, { ...request, id: 'outer', provider }, { ...command(selection === left ? right : left), id: 'other' },
      { ...request, id: 'duplicate' }, { ...request, id: 'duplicate' },
      { ...request, id: 'unknown', input: { command: 'echo sample', extra: true } },
    ]
    const f = fixture({
      [methods.bootstrap]: async () => catalog,
      [methods.get]: async () => ({ agent: { ...snapshot, pendingPermissions: requests }, project: null }),
      [methods.fetch]: async () => page([{ ...entry(1, answer('ok')), provider }]),
    })
    const model = createChatModel({ target })
    await model.connect(f.backend)
    assert.equal(model.getSnapshot().error, null)
    f.feeds[0]!.snapshot({ ...snapshot, pendingPermissions: requests })
    await flush()
    assert.equal(model.getSnapshot().rows[0]?.provider, provider)
    assert.deepEqual(model.getSnapshot().permissions.map(p => p.supported), [true, false, false, false, false, false])
    for (const item of requests) await model.respond(item.id, { behavior: 'deny' })
    assert.deepEqual(f.decisions, [[id, request.id, { behavior: 'deny' }]])
    await model.dispose()
  })
}

test('a built-in identity cannot stand in for a derived agent, and model suffixes are significant', async () => {
  for (const mismatch of [
    { provider: left.family, model: left.model }, { provider: left.id, model: 'model-v1' },
    { provider: left.id, model: null }, { provider: 'unlisted', model: left.model },
  ]) {
    const f = fixture({
      [methods.bootstrap]: async () => catalog,
      [methods.get]: async () => ({ agent: { ...agent, ...mismatch }, project: null }),
    })
    const model = createChatModel({ target })
    await model.connect(f.backend)
    assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
    assert.equal(f.feeds.length, 0)
    await model.dispose()
  }
})

for (const source of ['stream', 'history', 'snapshot'] as const) {
  test('an unrelated outer provider in ' + source + ' cannot change the selected agent or its permissions', async () => {
    const f = fixture({
      [methods.fetch]: async () => source === 'history'
        ? page([{ ...entry(1, answer('foreign')), provider: 'claude' }]) : page(),
    })
    const model = createChatModel({ target })
    await model.connect(f.backend)
    const feed = f.feeds[0]!
    feed.snapshot(source === 'snapshot' ? { ...agent, provider: 'claude' } : agent)
    if (source === 'stream') feed.event({ type: 'permission_requested', provider: 'claude', request: command(right) })
    await flush()
    assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
    assert.equal(model.getSnapshot().provider, 'codex')
    assert.deepEqual(model.getSnapshot().permissions, [])
    assert.deepEqual(model.getSnapshot().rows, [])
    assert.equal(feed.releases, 1)
    await model.dispose()
  })
}

test('a foreign history page cannot initiate a follow-up read or advance the saved cursor', async () => {
  let reads = 0
  const f = fixture({ [methods.fetch]: async () => {
    reads++
    return page([{ ...entry(1, answer('foreign')), provider: 'claude' }], { hasNewer: true })
  } })
  const model = createChatModel({ target })
  await model.connect(f.backend)
  f.feeds[0]!.snapshot()
  await flush()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
  assert.equal(model.getSnapshot().cursor, null)
  assert.equal(reads, 1)
  await model.dispose()
})

test('a create reply with the wrong model cannot bind or trigger a fallback create', async () => {
  let count = 0
  const f = fixture({
    [methods.bootstrap]: async () => catalog,
    [methods.create]: async (input) => {
      count++
      return { ...agent, id: input.agentId, provider: input.provider, model: 'model-v1' }
    },
  })
  const model = createChatModel()
  await model.connect(f.backend)
  model.setDraft('first')
  await model.send()
  assert.equal(model.getSnapshot().error?.code, 'oa:error.forbidden')
  assert.equal(model.getSnapshot().pending?.unconfirmed, true)
  model.setDraft('try again')
  await model.send()
  assert.equal(count, 1)
  assert.equal(f.feeds.length + f.sends.length, 0)
  await model.dispose()
})

test('an unavailable derived selection cannot send or silently switch to its base family', async () => {
  const f = fixture({ [methods.bootstrap]: async () => ({
    ...catalog, providers: [{ ...left, available: false }, { ...right, available: false }],
  }) })
  const model = createChatModel()
  await model.connect(f.backend)
  model.setProvider(left.id)
  model.setProvider(left.family)
  model.setDraft('keep')
  await model.send()
  assert.equal(model.getSnapshot().provider, null)
  assert.equal(model.getSnapshot().draft, 'keep')
  assert.equal(f.creates.length, 0)
  await model.dispose()
})

for (const selection of [left, right]) {
  test(selection.id + ' checks the attached agent before requesting another history page', async (t) => {
    let reads = 0
    const provider = selection.id
    const selected = { ...agent, provider, model: selection.model }
    const f = fixture({
      [methods.bootstrap]: async () => catalog,
      [methods.get]: async () => ({ agent: selected, project: null }),
      [methods.fetch]: async () => page([{ ...entry(1, answer('foreign')), provider }], {
        agent: { ...selected, model: 'different' }, hasNewer: ++reads === 1,
      }),
    })
    const model = createChatModel({ target })
    t.after(model.dispose)
    await model.connect(f.backend)
    f.feeds[0]!.snapshot(selected)
    await flush()
    const state = model.getSnapshot()
    assert.equal(state.error?.code, 'oa:error.forbidden')
    assert.equal(reads, 1)
    assert.equal(state.cursor, null)
    assert.deepEqual(state.rows, [])
    assert.equal(f.feeds[0]!.releases, 1)
  })
}
