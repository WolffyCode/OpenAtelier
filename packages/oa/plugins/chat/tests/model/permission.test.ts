import { canSend, canStop, type PermissionResult } from '../../src/client/model/index.ts'
/** Outstanding requests keep their native responses and independent submission state. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentPermissionRequest } from '@openatelier/contracts-backend'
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
    assert.equal(state().requests.pending.length, 1)
    assert.equal(state().requests.pending[0], item)
    assert.equal(canStop(state()), true)
    assert.equal(canSend(state()), false)
    await model.commands.requests.respond('other', { behavior })
    await Promise.all([model.commands.requests.respond(item.id, { behavior }), model.commands.requests.respond(item.id, { behavior })])
    assert.deepEqual(state().requests.result, { agentId: id, requestId: behavior, resolution: { behavior } })
    assert.deepEqual(decisions.at(-1), [id, behavior, { behavior }])
    feed.event(event)
    await flush()
    assert.deepEqual(state().requests.pending, [])
  }
  assert.equal(decisions.length, 2)
})

test('questions, special actions and persistent changes forward intact, and stop stays available', async () => {
  const { model, feed, decisions, calls, state } = await opened()
  const cases: Partial<AgentPermissionRequest>[] = [
    { kind: 'question', input: { questions: [{ header: 'key', question: 'value?', options: [] }] } },
    { kind: 'other' }, { kind: 'plan' }, { kind: 'mode' },
    { actions: [{ id: 'action', label: 'accept', behavior: 'allow', intent: 'implement' }] },
    { input: { questions: [] } }, { name: 'read' }, { input: { command: '  ' } },
    { input: { command: 'echo one', cwd: false } }, { input: { command: 'echo one', extra: true } },
    { provider: 'claude', name: 'Bash' }, { input: { command: 'echo one', description: 'other' } },
  ]
  const pendingPermissions = cases.map((patch, index) => ({ ...request, ...patch, id: String(index) }))
  feed.snapshot({ ...agent, status: 'running', pendingPermissions })
  await flush()
  assert.equal(state().requests.pending.length, cases.length)
  assert.deepEqual(state().requests.pending, pendingPermissions)
  const response = { behavior: 'allow' as const, selectedActionId: 'accept', updatedInput: { answers: { key: 'value' } },
    updatedPermissions: [{ type: 'permission' }] }
  for (const item of pendingPermissions) {
    await model.commands.requests.respond(item.id, response)
    await model.commands.requests.respond(item.id, { behavior: 'deny' })
  }
  assert.deepEqual(decisions, pendingPermissions.map(item => [id, item.id, response]))
  assert.equal(canStop(state()), true)
  await model.commands.composer.stop()
  assert.equal(calls.at(-1), 'cancel/' + id)
})

test('a full decision, mismatched result or late response cannot clear a different request', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  let count = 0
  const { model, feed, state } = await opened({ [methods.respond]: async () => {
    count++
    if (count === 1) return { agentId: id, requestId: 'other', resolution: { behavior: 'allow' } }
    return reply.promise
  } })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const response = { behavior: 'allow' as const, updatedPermissions: [{}] }
  await model.commands.requests.respond(request.id, response)
  assert.equal(count, 1)
  assert.equal(state().requests.failures[request.id]?.code, 'oa:error.conflict')
  assert.equal(state().requests.pending.length, 1)
  const waiting = model.commands.requests.respond(request.id, { behavior: 'allow' })
  assert.equal(Boolean(state().requests.submitting[request.id]), true)
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'deny' } })
  feed.event({ type: 'permission_requested', provider: 'codex', request: { ...request, id: 'new' } })
  await flush()
  reply.reject(Object.assign(new Error('timeout'), { code: 'DAEMON_REQUEST_TIMEOUT' }))
  await waiting
  assert.deepEqual(state().requests.pending.map(p => p.id), ['new'])
  assert.equal(state().requests.failures[request.id], undefined)
})

test('an unconfirmed permission decision allows a second explicit answer', async () => {
  let count = 0
  const { model, feed, state } = await opened({ [methods.respond]: async () => {
    count++
    throw Object.assign(new Error('timeout'), { code: 'DAEMON_REQUEST_TIMEOUT' })
  } })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'allow' })
  await model.commands.requests.respond(request.id, { behavior: 'deny' })
  assert.equal(count, 2)
  assert.equal(state().requests.failures[request.id]?.code, 'DAEMON_REQUEST_TIMEOUT')
  assert.equal(canStop(state()), true)
})

test('Claude command input permits a description and the decision never forwards suggested persistent permissions', async () => {
  const { feed, model, decisions, state } = await opened({
    [methods.get]: async () => ({ agent: { ...agent, provider: 'claude' }, project: null }),
  })
  const bash = { ...request, name: 'Bash', provider: 'claude', input: { command: 'echo sample', description: 'sample' },
    suggestions: [{ type: 'permission' }] }
  feed.event({ type: 'permission_requested', provider: 'claude', request: bash })
  await flush()
  assert.equal(state().requests.pending[0], bash)
  await model.commands.requests.respond(bash.id, { behavior: 'allow' })
  assert.deepEqual(decisions, [[id, bash.id, { behavior: 'allow' }]])
  feed.event({ type: 'permission_requested', provider: 'claude', request: {
    ...bash, id: 'invalid', input: { command: 'echo sample', cwd: '/workspace' },
  } })
  await flush()
  assert.deepEqual(state().requests.pending[0]?.input, { command: 'echo sample', cwd: '/workspace' })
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
  const first = model.commands.requests.respond(request.id, { behavior: 'allow' })
  const extra = { ...request, id: 'extra' }
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request }, extra] })
  await flush()
  const locks = state().requests.pending.map(p => [p.id, Boolean(state().requests.submitting[p.id])])
  const opposite = model.commands.requests.respond(request.id, { behavior: 'deny' })
  reply.resolve({ agentId: id, requestId: request.id, resolution: { behavior: 'allow' } })
  await Promise.all([first, opposite])
  assert.deepEqual(received, ['allow'])
  assert.deepEqual(locks, [[request.id, true], [extra.id, false]])
  assert.equal(reads.length, 2)
  assert.deepEqual(state().requests.pending.map(p => p.id), [extra.id])
})

test('an unconfirmed decision remains retryable by ID across snapshots until native resolution', async () => {
  let calls = 0
  const { model, state, feed } = await opened({ [methods.respond]: async () => {
    calls++
    throw Object.assign(new Error('timeout'), { code: 'DAEMON_REQUEST_TIMEOUT' })
  } })
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'allow' })
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request }] })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'deny' })
  assert.equal(calls, 2)
  assert.equal(Boolean(state().requests.submitting[request.id]), false)
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
  await flush()
  assert.deepEqual(state().requests.pending, [])
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  assert.deepEqual(state().requests.pending, [request])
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
    const pending = model.commands.requests.respond(request.id, { behavior: 'allow' })
    if (resolved) {
      feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
      await flush()
    }
    await model.commands.requests.respond(other.id, { behavior: 'deny' })
    const latest = state().requests.result
    assert.equal(latest?.requestId, other.id)
    first.resolve({ agentId: id, requestId: request.id, resolution: { behavior: 'allow' } })
    await pending
    assert.equal(state().requests.result, latest)
    assert.deepEqual(state().requests.pending, [])
  })
}

test('a rejected response releases only the lock and retains changed permission details', async () => {
  const waiting = Promise.withResolvers<PermissionResult>()
  const { model, state, feed } = await opened({ [methods.respond]: () => waiting.promise })
  feed.snapshot({ ...agent, pendingPermissions: [request] })
  await flush()
  const first = model.commands.requests.respond(request.id, { behavior: 'allow' })
  const changed = { ...request, kind: 'question' as const }
  feed.snapshot({ ...agent, pendingPermissions: [changed] })
  await flush()
  waiting.reject(new BackendError('oa:error.rejected'))
  await first
  assert.deepEqual(state().requests.pending, [changed])
  assert.deepEqual(state().requests.submitting, {})
  assert.equal(state().requests.failures[request.id]?.code, 'oa:error.rejected')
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
      const writing = model.commands.requests.respond(request.id, { behavior })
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
      assert.deepEqual(state().requests.result, result)
      reply.resolve(result)
      await writing
      if (order !== 'terminal first') finish()
      await flush()
      assert.equal(state().requests.result, result)
      assert.equal(state().timeline.running, false)
      assert.deepEqual(state().requests.pending, [])
      feed.snapshot({ ...agent, pendingPermissions: [] })
      await flush()
      await model.commands.requests.respond(request.id, { behavior })
      assert.equal(calls, 1)
      assert.equal(state().requests.result, result)
      feed.event({ type: 'turn_started', provider: 'codex', turnId: 'b' })
      await flush()
      assert.equal(state().requests.result, null)
      feed.snapshot({ ...agent, pendingPermissions: [request] })
      await flush()
      assert.deepEqual(state().requests.pending, [request])
      await model.commands.requests.respond(request.id, { behavior })
      assert.equal(calls, 2)
      assert.equal(state().requests.result, result)
    })
  }
}

test('a terminal event keeps the prompt but a successful receipt still belongs to its turn', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const writing = model.commands.requests.respond(request.id, { behavior: 'deny' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'a' })
  await flush()
  assert.equal(state().requests.result, null)
  assert.deepEqual(state().requests.pending, [request])
  const result = { agentId: id, requestId: request.id, resolution: { behavior: 'deny' } } as const
  reply.resolve(result)
  await writing
  assert.equal(state().requests.result, result)
  model.commands.composer.setText('next')
  await model.commands.composer.send()
  assert.equal(state().requests.result, null)
})

for (const replace of ['request', 'turn', 'snapshot'] as const) {
  test('late resolution and receipt cannot revive a decision after a new ' + replace, async () => {
    const reply = Promise.withResolvers<PermissionResult>()
    const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
    feed.event({ type: 'turn_started', provider: 'codex', turnId: 'a' })
    feed.event({ type: 'permission_requested', provider: 'codex', request })
    await flush()
    const writing = model.commands.requests.respond(request.id, { behavior: 'allow' })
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
    assert.equal(state().requests.result, null)
    reply.resolve({ agentId: id, requestId: request.id, resolution })
    await writing
    assert.equal(state().requests.result, null)
    if (replace === 'request') assert.equal(state().requests.pending[0]?.id, 'next')
  })
}

test('a matching native resolution settles only its own unconfirmed decision', async () => {
  const { model, feed, state } = await opened({
    [methods.respond]: async () => { throw Object.assign(new Error('timeout'), { code: 'DAEMON_REQUEST_TIMEOUT' }) },
  })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'allow' })
  const resolution = { behavior: 'deny' } as const
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: 'other', resolution })
  await flush()
  assert.equal(state().requests.result, null)
  assert.equal(state().requests.failures[request.id]?.code, 'DAEMON_REQUEST_TIMEOUT')
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution })
  await flush()
  assert.equal(state().requests.failures[request.id], undefined)
  assert.deepEqual(state().requests.result, { agentId: id, requestId: request.id, resolution })
})

test('a snapshot for a new turn retires an earlier decision even without a prior active turn ID', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'allow' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 'first' })
  await flush()
  assert.equal(state().requests.result?.requestId, request.id)
  feed.snapshot({ ...agent, activeTurn: { turnId: 'next', startedAt: null }, status: 'running' })
  await flush()
  assert.equal(state().requests.result, null)
})

test('a new prompt clears the prior decision and a duplicate resolution cannot overwrite it', async () => {
  const { model, feed, state } = await opened()
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  await model.commands.requests.respond(request.id, { behavior: 'deny' })
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
  await flush()
  assert.equal(state().requests.result?.resolution.behavior, 'deny')
  feed.snapshot({ ...agent, pendingPermissions: [{ ...request, id: 'second' }] })
  await flush()
  assert.equal(state().requests.result, null)
  assert.equal(state().requests.pending[0]?.id, 'second')
})

test('a different agent receipt or unrelated resolution never supplies a terminal decision', async () => {
  const reply = Promise.withResolvers<PermissionResult>()
  const { model, feed, state } = await opened({ [methods.respond]: () => reply.promise })
  feed.event({ type: 'permission_requested', provider: 'codex', request })
  await flush()
  const waiting = model.commands.requests.respond(request.id, { behavior: 'allow' })
  feed.event({ type: 'turn_completed', provider: 'codex', turnId: 't' })
  feed.event({ type: 'permission_resolved', provider: 'codex', requestId: 'unrelated', resolution: { behavior: 'allow' } })
  await flush()
  reply.resolve({ agentId: 'different', requestId: request.id, resolution: { behavior: 'allow' } })
  await waiting
  assert.equal(state().requests.result, null)
})

const activeA = { ...agent, status: 'running', activeTurn: { turnId: 'a', startedAt: null } } as const
const activeB = { ...activeA, activeTurn: { turnId: 'b', startedAt: null } }
const withoutTurn = { ...activeA, activeTurn: null, pendingPermissions: [request] }

for (const route of ['snapshot', 'refresh'] as const) {
  for (const same of [true, false]) {
    test('a request keeps its known turn through an unnumbered snapshot and ' + route + ', same turn ' + same, async (t) => {
      const reply = Promise.withResolvers<PermissionResult>()
      const { model, state, feed, feeds, handlers } = await opened({ [methods.respond]: () => reply.promise })
      t.after(model.dispose)
      feed.snapshot(activeA)
      feed.event({ type: 'permission_requested', provider: 'codex', request })
      feed.snapshot(withoutTurn)
      await flush()
      assert.equal(state().session.agent?.activeTurn, null)
      const resolution = { behavior: 'deny' } as const
      const writing = model.commands.requests.respond(request.id, resolution)
      const next = same ? activeA : activeB
      if (route === 'refresh') {
        Object.assign(handlers, { [methods.get]: async () => ({ agent: next, project: null }) })
        await model.commands.session.refresh()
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
      assert.equal(state().requests.result, same ? result : null)
      assert.equal(changes, same ? 1 : 0)
      if (!same) assert.equal(state(), before)
    })
  }
}

for (const nativeFirst of [true, false]) {
  test('a receipt after a new turn settles only the still pending request, prior native resolution ' + nativeFirst, async (t) => {
    const reply = Promise.withResolvers<PermissionResult>()
    const { model, state, feed } = await opened({ [methods.respond]: () => reply.promise })
    t.after(model.dispose)
    feed.snapshot({ ...activeA, pendingPermissions: [request] })
    await flush()
    const resolution = { behavior: 'allow' } as const
    const writing = model.commands.requests.respond(request.id, resolution)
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
    assert.deepEqual(before.requests.pending, nativeFirst ? [] : [request])
    assert.deepEqual(state().requests.pending, [])
    assert.equal(changes, nativeFirst ? 0 : 1)
    if (nativeFirst) assert.equal(state(), before)
    assert.equal(state().requests.result, null)
  })
}

for (const code of ['oa:error.rejected', 'DAEMON_REQUEST_TIMEOUT'] as const) {
  test('missing turn metadata preserves the approval retry policy for ' + code, async (t) => {
    let calls = 0
    const { model, state, feed } = await opened({ [methods.respond]: async () => {
      calls++
      throw Object.assign(new Error(code), { code })
    } })
    t.after(model.dispose)
    feed.snapshot({ ...activeA, pendingPermissions: [request] })
    feed.snapshot(withoutTurn)
    await flush()
    await model.commands.requests.respond(request.id, { behavior: 'allow' })
    feed.snapshot(withoutTurn)
    await flush()
    assert.equal(state().requests.failures[request.id]?.code, code)
    await model.commands.requests.respond(request.id, { behavior: 'deny' })
    assert.equal(calls, 2)
    feed.snapshot(activeB)
    await flush()
    const before = state()
    let changes = 0
    model.subscribe(() => changes++)
    feed.event({ type: 'permission_resolved', provider: 'codex', requestId: request.id, resolution: { behavior: 'allow' } })
    await flush()
    assert.equal(state().requests.result, null)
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
  const writing = model.commands.requests.respond(request.id, resolution)
  feed.snapshot(activeB)
  await flush()
  const before = state()
  reply.resolve({ agentId: id, requestId: request.id, resolution })
  await writing
  assert.equal(state().requests.result, null)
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
  const writing = model.commands.requests.respond(request.id, resolution)
  feed.snapshot({ ...activeA, pendingPermissions: [request] })
  feed.snapshot(withoutTurn)
  await flush()
  const duplicate = model.commands.requests.respond(request.id, { behavior: 'deny' })
  assert.equal(calls, 1)
  await duplicate
  feed.snapshot(activeA)
  await flush()
  const result = { agentId: id, requestId: request.id, resolution }
  reply.resolve(result)
  await writing
  assert.equal(state().requests.result, result)
})

test('a request in a later native snapshot stays actionable across different turns', async (t) => {
  const { model, state, feed, decisions } = await opened()
  t.after(model.dispose)
  feed.snapshot({ ...activeA, pendingPermissions: [request] })
  feed.snapshot(withoutTurn)
  feed.snapshot(activeB)
  feed.snapshot({ ...activeB, pendingPermissions: [request] })
  await flush()
  assert.deepEqual(state().requests.pending, [request])
  await model.commands.requests.respond(request.id, { behavior: 'allow' })
  assert.deepEqual(state().requests.pending, [])
  assert.deepEqual(decisions, [[id, request.id, { behavior: 'allow' }]])
})

test('two different prompts keep their exact pending objects, submissions and failures independent', async (t) => {
  const first = Promise.withResolvers<PermissionResult>()
  const second = Promise.withResolvers<PermissionResult>()
  const { model, state, feed } = await opened({ [methods.respond]: async (_, key) =>
    key === request.id ? first.promise : second.promise })
  t.after(model.dispose)
  const other = { ...request, id: 'second' }
  feed.snapshot({ ...agent, pendingPermissions: [request, other] })
  await flush()
  const a = model.commands.requests.respond(request.id, { behavior: 'allow' })
  const b = model.commands.requests.respond(other.id, { behavior: 'deny' })
  assert.deepEqual(state().requests.submitting, { ask: true, second: true })
  const failure = { name: 'RemoteFailure', message: '原始错误', detail: { index: 1 } }
  first.reject(failure)
  await a
  assert.deepEqual(state().requests.failures, { ask: failure })
  assert.deepEqual(state().requests.submitting, { second: true })
  second.resolve({ agentId: id, requestId: other.id, resolution: { behavior: 'deny' } })
  await b
  assert.deepEqual(state().requests.submitting, {})
  assert.deepEqual(state().requests.failures, { ask: failure })
  assert.equal(state().requests.pending[0], request)
  assert.equal(state().requests.pending.length, 1)
})

test('a Codex plan remains actionable after completion, another turn and a new pending snapshot', async (t) => {
  const { model, state, feed, decisions } = await opened()
  t.after(model.dispose)
  const plan = { id: 'plan', provider: 'codex', kind: 'plan', name: 'Plan', input: { plan: 'review this' } } as const
  feed.event({ type: 'turn_started', turnId: 'first', provider: 'codex' })
  feed.event({ type: 'permission_requested', provider: 'codex', request: plan })
  feed.event({ type: 'turn_completed', turnId: 'first', provider: 'codex' })
  await flush()
  assert.equal(state().requests.pending[0], plan)
  assert.equal(state().timeline.running, false)
  feed.event({ type: 'turn_started', turnId: 'next', provider: 'codex' })
  await flush()
  assert.equal(state().requests.pending[0], plan)
  const updated = { ...plan, input: { plan: 'revised' } }
  feed.snapshot({ ...agent, pendingPermissions: [updated] })
  await flush()
  assert.equal(state().requests.pending[0], updated)
  const response = { behavior: 'allow', selectedActionId: 'implement' } as const
  await model.commands.requests.respond(plan.id, response)
  assert.deepEqual(decisions, [[id, plan.id, response]])
  assert.deepEqual(state().requests.pending, [])
})
