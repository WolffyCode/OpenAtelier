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
