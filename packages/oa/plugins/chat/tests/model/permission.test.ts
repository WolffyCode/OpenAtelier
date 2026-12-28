/** Only an outstanding, representable one-time request may accept a decision. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest, PermissionResult } from '@openatelier/contracts-backend'
import { agent, flush, id, opened } from './fixtures.ts'

const request: AgentPermissionRequest = {
  id: 'ask', kind: 'tool', name: 'CodexBash', provider: 'codex', input: { command: 'echo sample', cwd: '/workspace' },
}

test('unsequenced requests deduplicate by ID and allow and deny return their native resolutions', async () => {
  const { model, feed, state, decisions } = await opened()
  for (const behavior of ['allow', 'deny'] as const) {
    const item = { ...request, id: behavior }
    const event = { type: 'permission_requested', request: item, provider: 'codex' } as const
    feed.event(event)
    feed.event(event)
    await flush()
    assert.equal(state().permissions.length, 1)
    assert.equal(state().permissions[0]?.request, item)
    assert.equal(state().canStop, true)
    assert.equal(state().canSend, false)
    await model.respond('other', { behavior })
    await Promise.all([model.respond(item.id, { behavior }), model.respond(item.id, { behavior })])
    assert.deepEqual(state().permissionResult, { agentId: id, requestId: behavior, resolution: { behavior } })
    assert.deepEqual(decisions.at(-1), [id, behavior, { behavior }])
    feed.event(event)
    await flush()
    assert.deepEqual(state().permissions, [])
  }
  assert.equal(decisions.length, 2)
})

test('questions, special actions and persistent changes never forward, and stop stays available', async () => {
  const { model, feed, decisions, calls, state } = await opened()
  const cases: Partial<AgentPermissionRequest>[] = [
    { kind: 'question' }, { kind: 'other' }, { kind: 'plan' }, { kind: 'mode' },
    { actions: [{ id: 'action', label: 'accept', behavior: 'allow', intent: 'implement' }] },
    { input: { questions: [] } }, { name: 'read' }, { input: { command: '  ' } },
    { input: { command: 'echo one', cwd: false } }, { input: { command: 'echo one', extra: true } },
    { provider: 'claude', name: 'Bash' }, { input: { command: 'echo one', description: 'other' } },
  ]
  const pendingPermissions = cases.map((patch, index) => ({ ...request, ...patch, id: String(index) }))
  feed.snapshot({ ...agent, pendingPermissions })
  await flush()
  assert.equal(state().permissions.length, cases.length)
  for (const { request: item, supported } of state().permissions) {
    assert.equal(supported, false)
    await model.respond(item.id, { behavior: 'allow' })
    await model.respond(item.id, { behavior: 'deny' })
  }
  assert.equal(decisions.length, 0)
  assert.equal(state().canStop, true)
  await model.stop()
  assert.equal(calls.at(-1), 'cancel/' + id)
})

test('a forged decision, mismatched result or late response cannot clear a different request', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  let count = 0
  const { model, feed, state } = await opened({ [methods.respond]: async () => {
    count++
    if (count === 1) return { agentId: id, requestId: 'other', resolution: { behavior: 'allow' } }
    return reply.promise
  } })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const forged = { behavior: 'allow', updatedPermissions: [{}] } as const
  await model.respond(request.id, forged)
  assert.equal(count, 0)
  await model.respond(request.id, { behavior: 'deny' })
  assert.equal(state().error?.code, 'oa:error.conflict')
  assert.equal(state().permissions.length, 1)
  const waiting = model.respond(request.id, { behavior: 'allow' })
  assert.equal(state().permissions[0]?.responding, true)
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'deny' } })
  feed.event({ type: 'permission_requested', provider: 'codex', request: { ...request, id: 'new' } })
  await flush()
  reply.reject(new BackendError('oa:error.unconfirmed'))
  await waiting
  assert.deepEqual(state().permissions.map(p => p.request.id), ['new'])
  assert.equal(state().error, null)
})

test('an unconfirmed permission decision blocks a second click as well as the opposite decision', async () => {
  let count = 0
  const { model, feed, state } = await opened({ [methods.respond]: async () => {
    count++
    throw new BackendError('oa:error.unconfirmed')
  } })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.respond(request.id, { behavior: 'allow' })
  await model.respond(request.id, { behavior: 'deny' })
  assert.equal(count, 1)
  assert.equal(state().error?.code, 'oa:error.unconfirmed')
  assert.equal(state().canStop, true)
})

test('Claude command input permits a description and the decision never forwards suggested persistent permissions', async () => {
  const { feed, model, decisions, state } = await opened({
    [methods.get]: async () => ({ agent: { ...agent, provider: 'claude' }, project: null }),
  })
  const bash = { ...request, name: 'Bash', provider: 'claude', input: { command: 'echo sample', description: 'sample' },
    suggestions: [{ type: 'permission' }] }
  feed.event({ type: 'permission_requested', provider: 'claude', request: bash })
  await flush()
  assert.equal(state().permissions[0]?.supported, true)
  await model.respond(bash.id, { behavior: 'allow' })
  assert.deepEqual(decisions, [[id, bash.id, { behavior: 'allow' }]])
  feed.event({ type: 'permission_requested', provider: 'claude', request: {
    ...bash, id: 'invalid', input: { command: 'echo sample', cwd: '/workspace' },
  } })
  await flush()
  assert.equal(state().permissions[0]?.supported, false)
})

test('a repeated snapshot updates the displayed requests without unlocking an in-flight decision', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  const received: string[] = []
  const { model, state, feed, reads } = await opened({ [methods.respond]: async (_agentId, _id, decision) => {
    received.push(decision.behavior)
    return reply.promise
  } })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const first = model.respond(request.id, { behavior: 'allow' })
  const extra = { ...request, id: 'extra' }
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request }, extra] })
  await flush()
  const locks = state().permissions.map(p => [p.request.id, p.responding])
  const opposite = model.respond(request.id, { behavior: 'deny' })
  reply.resolve({ agentId: id, requestId: request.id, resolution: { behavior: 'allow' } })
  await Promise.all([first, opposite])
  assert.deepEqual(received, ['allow'])
  assert.deepEqual(locks, [[request.id, true], [extra.id, false]])
  assert.equal(reads.length, 2)
  assert.deepEqual(state().permissions.map(p => p.request.id), [extra.id])
})

test('an unconfirmed decision remains locked by ID across snapshots until native resolution', async () => {
  let calls = 0
  const { model, state, feed } = await opened({ [methods.respond]: async () => {
    calls++
    throw new BackendError('oa:error.unconfirmed')
  } })
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  await model.respond(request.id, { behavior: 'allow' })
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request }] })
  await flush()
  await model.respond(request.id, { behavior: 'deny' })
  assert.equal(calls, 1)
  assert.equal(state().permissions[0]?.responding, true)
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  assert.deepEqual(state().permissions, [])
})

for (const resolved of [true, false]) {
  test('a late approval receipt preserves the more recent result with prior resolution ' + resolved, async () => {
    const first = Promise.withResolvers<PermissionResult>()
    const other = { ...request, id: 'second' }
    const { model, state, feed } = await opened({ [methods.respond]: async (agentId, requestId, resolution) => {
      if (requestId === request.id) return first.promise
      return { agentId, requestId, resolution }
    } })
    feed.snapshot({ ...agent, pendingPermissions: [request, other] })
    await flush()
    const pending = model.respond(request.id, { behavior: 'allow' })
    if (resolved) {
      feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
      await flush()
    }
    await model.respond(other.id, { behavior: 'deny' })
    const latest = state().permissionResult
    assert.equal(latest?.requestId, other.id)
    first.resolve({ agentId: id, requestId: request.id, resolution: { behavior: 'allow' } })
    await pending
    assert.equal(state().permissionResult, latest)
    assert.deepEqual(state().permissions, [])
  })
}

test('a rejected response releases only the lock and retains changed permission details', async () => {
  const waiting = Promise.withResolvers<PermissionResult>()
  const { model, state, feed } = await opened({ [methods.respond]: () => waiting.promise })
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  const first = model.respond(request.id, { behavior: 'allow' })
  const changed = { ...request, kind: 'question' as const }
  feed.snapshot({ ...agent, pendingPermissions: [changed] })
  await flush()
  waiting.reject(new BackendError('oa:error.rejected'))
  await first
  assert.deepEqual(state().permissions, [{ request: changed, supported: false, responding: false }])
})

for (const behavior of ['allow', 'deny'] as const) {
  for (const order of ['terminal first', 'resolution first', 'receipt first'] as const) {
    test(behavior + ' remains visible after the turn with ' + order, async () => {
      const reply = Promise.withResolvers<PermissionResult>()
      let calls = 0
      const { model, state, feed } = await opened({ [methods.respond]: () => { calls++; return reply.promise } })
      feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
      feed.event({ type: 'permission_requested', provider: 'codex', request })
      await flush()
      const writing = model.respond(request.id, { behavior })
      const resolution = { behavior }
      const result = { agentId: id, requestId: request.id, resolution }
      const finish = () => feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
      if (order === 'terminal first') finish()
      if (order === 'receipt first') {
        reply.resolve(result)
        await writing
      }
      feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
      await flush()
      assert.deepEqual(state().permissionResult, result)
      reply.resolve(result)
      await writing
      if (order !== 'terminal first') finish()
      await flush()
      assert.equal(state().permissionResult, result)
      assert.equal(state().running, false)
      assert.deepEqual(state().permissions, [])
      feed.snapshot({ ...agent, pendingPermissions: [request] })
      await flush()
      await model.respond(request.id, { behavior })
      assert.equal(calls, 1)
      assert.equal(state().permissionResult, result)
      feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
      await flush()
      assert.equal(state().permissionResult, null)
    })
  }
}

test('a terminal event removes the prompt but a successful receipt still belongs to its turn', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const writing = model.respond(request.id, { behavior: 'deny' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
  await flush()
  assert.equal(state().permissionResult, null)
  const result = { agentId: id, requestId: request.id, resolution: { behavior: 'deny' } } as const
  reply.resolve(result)
  await writing
  assert.equal(state().permissionResult, result)
  model.setDraft('next')
  await model.send()
  assert.equal(state().permissionResult, null)
})

for (const replace of ['request', 'turn', 'snapshot'] as const) {
  test('late resolution and receipt cannot revive a decision after a new ' + replace, async () => {
    const reply = Promise.withResolvers<PermissionResult>()
    const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
    feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
    feed.event({ type: 'permission_requested', provider: 'codex', request })
    await flush()
    const writing = model.respond(request.id, { behavior: 'allow' })
    if (replace === 'request') {
      feed.event({ type: 'permission_requested', provider: 'codex', request: { ...request, id: 'next' } })
    } else if (replace === 'turn') {
      feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
    } else {
      feed.snapshot({ ...agent, status: 'running', activeTurn: { turnId: 'b', startedAt: null } })
    }
    const resolution = { behavior: 'allow' } as const
    feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
    await flush()
    assert.equal(state().permissionResult, null)
    reply.resolve({ agentId: id, requestId: request.id, resolution })
    await writing
    assert.equal(state().permissionResult, null)
    if (replace === 'request') assert.equal(state().permissions[0]?.request.id, 'next')
  })
}

test('a matching native resolution settles only its own unconfirmed decision', async () => {
  const { model, feed, state } = await opened({
    [methods.respond]: async () => { throw new BackendError('oa:error.unconfirmed') },
  })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.respond(request.id, { behavior: 'allow' })
  const resolution = { behavior: 'deny' } as const
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: 'other', resolution })
  await flush()
  assert.equal(state().permissionResult, null)
  assert.equal(state().error?.code, 'oa:error.unconfirmed')
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
  await flush()
  assert.equal(state().error, null)
  assert.deepEqual(state().permissionResult, { agentId: id, requestId: request.id, resolution })
})

test('a snapshot for a new turn retires an earlier decision even without a prior active turn ID', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.respond(request.id, { behavior: 'allow' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'first' })
  await flush()
  assert.equal(state().permissionResult?.requestId, request.id)
  feed.snapshot({ ...agent, activeTurn: { turnId: 'next', startedAt: null }, status: 'running' })
  await flush()
  assert.equal(state().permissionResult, null)
})

test('a new prompt clears the prior decision and a duplicate resolution cannot overwrite it', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.respond(request.id, { behavior: 'deny' })
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
  await flush()
  assert.equal(state().permissionResult?.resolution.behavior, 'deny')
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request, id: 'second' }] })
  await flush()
  assert.equal(state().permissionResult, null)
  assert.equal(state().permissions[0]?.request.id, 'second')
})

test('a different agent receipt or unrelated resolution never supplies a terminal decision', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const waiting = model.respond(request.id, { behavior: 'allow' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 't' })
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: 'unrelated', resolution: { behavior: 'allow' } })
  await flush()
  reply.resolve({ agentId: 'different', requestId: request.id, resolution: { behavior: 'allow' } })
  await waiting
  assert.equal(state().permissionResult, null)
})

const activeA = { ...agent, status: 'running', activeTurn: { turnId: 'a', startedAt: null } } as const
const activeB = { ...activeA, activeTurn: { turnId: 'b', startedAt: null } }
const withoutTurn = { ...activeA, activeTurn: null, pendingPermissions: [request] }

for (const route of ['snapshot', 'refresh'] as const) {
  for (const same of [true, false]) {
    test('a request keeps its known turn through an unnumbered snapshot and ' + route + ', same turn ' + same, async (t) => {
      const reply = Promise.withResolvers<PermissionResult>()
      const { model, state, feed, feeds, backend } = await opened({ [methods.respond]: () => reply.promise })
      t.after(model.dispose)
      feed.snapshot(activeA)
      feed.event({ type: 'permission_requested', provider: 'codex', request })
      feed.snapshot(withoutTurn)
      await flush()
      assert.equal(state().agent?.activeTurn, null)
      const resolution = { behavior: 'deny' } as const
      const writing = model.respond(request.id, resolution)
      const next = same ? activeA : activeB
      if (route === 'refresh') {
        backend[methods.get] = async () => ({ agent: next, project: null })
        await model.refresh()
      }
      const current = feeds.at(-1)!
      current.snapshot(next)
      if (same) current.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
      await flush()
      const before = state()
      let changes = 0
      model.subscribe(() => changes++)
      const result = { agentId: id, requestId: request.id, resolution }
      reply.resolve(result)
      await writing
      assert.equal(state().permissionResult, same ? result : null)
      assert.equal(changes, same ? 1 : 0)
      if (!same) assert.equal(state(), before)
    })
  }
}

for (const nativeFirst of [true, false]) {
  test('a successful receipt after a new turn is silent, prior native resolution ' + nativeFirst, async (t) => {
    const reply = Promise.withResolvers<PermissionResult>()
    const { model, state, feed } = await opened({ [methods.respond]: () => reply.promise })
    t.after(model.dispose)
    feed.snapshot({ ...activeA, pendingPermissions: [request] })
    await flush()
    const resolution = { behavior: 'allow' } as const
    const writing = model.respond(request.id, resolution)
    if (nativeFirst) feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
    feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
    feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
    await flush()
    const before = state()
    let changes = 0
    model.subscribe(() => changes++)
    reply.resolve({ agentId: id, requestId: request.id, resolution })
    await writing
    feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
    await flush()
    assert.equal(changes, 0)
    assert.equal(state(), before)
    assert.equal(state().permissionResult, null)
  })
}

for (const code of ['oa:error.rejected', 'oa:error.unconfirmed'] as const) {
  test('missing turn metadata preserves the approval retry policy for ' + code, async (t) => {
    let calls = 0
    const { model, state, feed } = await opened({ [methods.respond]: async () => {
      calls++
      throw new BackendError(code)
    } })
    t.after(model.dispose)
    feed.snapshot({ ...activeA, pendingPermissions: [request] })
    feed.snapshot(withoutTurn)
    await flush()
    await model.respond(request.id, { behavior: 'allow' })
    feed.snapshot(withoutTurn)
    await flush()
    assert.equal(state().error?.code, code)
    await model.respond(request.id, { behavior: 'deny' })
    assert.equal(calls, code === 'oa:error.rejected' ? 2 : 1)
    feed.snapshot(activeB)
    await flush()
    const before = state()
    let changes = 0
    model.subscribe(() => changes++)
    feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
    await flush()
    assert.equal(state().permissionResult, null)
    assert.equal(changes, 0)
    assert.equal(state(), before)
  })
}

test('a request with no known turn cannot claim a newly identified turn after the request vanished', async (t) => {
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, state, feed } = await opened({ [methods.respond]: () => reply.promise })
  t.after(model.dispose)
  feed.snapshot(withoutTurn)
  await flush()
  const resolution = { behavior: 'allow' } as const
  const writing = model.respond(request.id, resolution)
  feed.snapshot(activeB)
  await flush()
  const before = state()
  reply.resolve({ agentId: id, requestId: request.id, resolution })
  await writing
  assert.equal(state().permissionResult, null)
  assert.equal(state(), before)
})

test('a still pending request can establish its previously unknown turn without a second submission', async (t) => {
  const reply = Promise.withResolvers<PermissionResult>()
  let calls = 0
  const { model, feed, state } = await opened({ [methods.respond]: () => { calls++; return reply.promise } })
  t.after(model.dispose)
  feed.snapshot(withoutTurn)
  await flush()
  const resolution = { behavior: 'allow' } as const
  const writing = model.respond(request.id, resolution)
  feed.snapshot({ ...activeA, pendingPermissions: [request] })
  feed.snapshot(withoutTurn)
  await flush()
  const duplicate = model.respond(request.id, { behavior: 'deny' })
  assert.equal(calls, 1)
  await duplicate
  feed.snapshot(activeA)
  await flush()
  const result = { agentId: id, requestId: request.id, resolution }
  reply.resolve(result)
  await writing
  assert.equal(state().permissionResult, result)
})

test('a prior request cannot be reactivated by a later snapshot of a different turn', async (t) => {
  const { model, state, feed, decisions } = await opened()
  t.after(model.dispose)
  feed.snapshot({ ...activeA, pendingPermissions: [request] })
  feed.snapshot(withoutTurn)
  feed.snapshot(activeB)
  feed.snapshot({ ...activeB, pendingPermissions: [request] })
  await flush()
  await model.respond(request.id, { behavior: 'allow' })
  assert.deepEqual(state().permissions, [])
  assert.deepEqual(decisions, [])
})
