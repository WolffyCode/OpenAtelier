/** Session view, empty creation and first delivery against a structural daemon with the daemon's receipt rules. */
import assert from 'node:assert/strict'
import { expectTypeOf, test } from 'vitest'
import type { createHostClient } from '@getpaseo/client/node'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { InstanceId, NativeFrame, NativeId, NativeRef, ProviderKey, Reservation } from '@openatelier/agent-contracts/host'
import type { AgentId, MessageId, OperationId, SendInput } from '@openatelier/agent-contracts/public'
import { claudeCodeId } from '../src/catalog.ts'
import type { PaseoClient } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { ClaudeSessions, nativeSession, paseoProvider } from '../src/sessions.ts'
import { agentSnapshot, claudeSnapshot, fakePaseo, fakeRuntime, hostId, next } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const cwd = '/work/project'
const signal = new AbortController().signal
const proposedId = brandString<OaSessionId>('oa-1')
const operationId = brandString<OperationId>('operation-1')
const messageId = brandString<MessageId>('message-1')

function reservation(patch: { modelId?: string; modeId?: string } = {}): Reservation {
  return { proposedId, input: { operationId, hostId, agentId: claudeCodeId, cwd, ...patch } }
}

function ref(id: string, owner: InstanceId = instance): NativeRef {
  return { provider: paseoProvider, instance: owner, id: brandString<NativeId>(id) }
}

function prompt(...texts: string[]): SendInput {
  return { operationId, prompt: texts.map(text => ({ type: 'text', text })) }
}

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  return { ...paseo, ...doubles, sessions: new ClaudeSessions(doubles.runtime, instance) }
}

function failsWith(code: string) {
  return (error: unknown) => error instanceof ProviderFailure && error.code === code
}

test('a daemon agent maps to the native view with its claimed id and recovery state', () => {
  const agent = agentSnapshot({
    title: 'Fix it', archivedAt: '2026-12-15T00:00:02.000Z', requiresAttention: true, metadata: { 'oa.sessionId': 'oa-9' },
  })
  assert.deepEqual(nativeSession(agent, instance), {
    native: ref('agent-1'), claimedId: 'oa-9', agentId: claudeCodeId, title: 'Fix it', cwd,
    updatedAt: Date.parse('2026-12-15T00:00:01.000Z'), archived: true, unread: true, reachable: true,
    status: 'idle', modelId: 'opus', modeId: 'default', recovery: 'ready', actions: ['send'],
  })
  const bare = nativeSession(agentSnapshot({ model: null, currentModeId: null, metadata: { 'oa.sessionId': 7 } }), instance)
  assert.deepEqual([bare?.title, 'claimedId' in bare!, 'modelId' in bare!, 'modeId' in bare!], ['', false, false, false])
})

const states = [
  [{ status: 'initializing' }, 'running', 'ready', ['send']],
  [{ status: 'running' }, 'running', 'ready', ['send']],
  [{ status: 'error' }, 'error', 'ready', ['send']],
  [{ pendingPermissions: [{ id: 'p', provider: 'claude', name: 'Bash', kind: 'tool' }] }, 'needs-input', 'ready', ['send']],
  [{ status: 'closed', persistence: { provider: 'claude', sessionId: 's' } }, 'closed', 'requires-resume', ['send']],
  [{ status: 'closed' }, 'closed', 'history-only', []],
  [{ providerUnavailable: true }, 'idle', 'ready', []],
] as const
for (const [patch, status, recovery, actions] of states) {
  test(`${JSON.stringify(patch)} maps to ${status}, ${recovery}`, () => {
    const session = nativeSession(agentSnapshot(patch as Parameters<typeof agentSnapshot>[0]), instance)
    assert.deepEqual([session?.status, session?.recovery, session?.actions], [status, recovery, actions])
  })
}

for (const patch of [{ provider: 'codex' }, { internal: true }, { background: true }] as const) {
  test(`${JSON.stringify(patch)} is not offered`, () => {
    assert.equal(nativeSession(agentSnapshot(patch), instance), undefined)
  })
}

test('the view starts with every page, then applies upserts and removals', async () => {
  const { sessions, state, calls, publish, observers } = setup()
  state.pageLimit = 2
  state.agents = [
    agentSnapshot({ id: 'a' }), agentSnapshot({ id: 'b', provider: 'codex' }), agentSnapshot({ id: 'c' }),
    agentSnapshot({ id: 'd' }), agentSnapshot({ id: 'e' }),
  ]
  const stream = sessions.follow(signal)
  const baseline = await next(stream)
  assert.equal(baseline.kind, 'baseline')
  assert.deepEqual(baseline.kind === 'baseline' && baseline.entries.map(entry => entry.native.id), ['a', 'c', 'd', 'e'])
  assert.deepEqual(calls.fetchAgents.mock.calls.map(([query]) => query.page.cursor), ['2', '4'])
  assert.deepEqual(calls.observeAgents.mock.calls[0]![0].filter, { includeArchived: true })
  for (const observer of observers) observer.update({ type: 'providers_snapshot_update', payload: { entries: [], generatedAt: 'now' } })
  publish({ kind: 'upsert', agent: agentSnapshot({ id: 'f', title: 'New' }) })
  publish({ kind: 'remove', agentId: 'a' })
  publish({ kind: 'upsert', agent: agentSnapshot({ id: 'c', internal: true }) })
  const frames: NativeFrame[] = [await next(stream), await next(stream), await next(stream)]
  assert.deepEqual(frames.map(frame => frame.kind), ['upsert', 'remove', 'remove'])
  assert.deepEqual(frames[1], { kind: 'remove', key: ref('a') })
  assert.deepEqual(frames[2], { kind: 'remove', key: ref('c') })
})

test('an older copy of an agent never replaces a newer one, across pages or from buffered updates', async () => {
  const { sessions, state, calls, publish } = setup()
  const at = (second: number) => `2026-12-15T00:00:0${String(second)}.000Z`
  state.pageLimit = 1
  state.agents = [agentSnapshot({ id: 'a', title: 'old', updatedAt: at(1) }), agentSnapshot({ id: 'b', updatedAt: at(1) })]
  calls.fetchAgents.mockImplementationOnce(async () => {
    // While the second page is read, the subscription reports an update that the page already supersedes.
    publish({ kind: 'upsert', agent: agentSnapshot({ id: 'b', title: 'stale', updatedAt: at(1) }) })
    publish({ kind: 'upsert', agent: agentSnapshot({ id: 'a', title: 'stale', updatedAt: at(0) }) })
    return {
      entries: [{ agent: agentSnapshot({ id: 'b', title: 'paged', updatedAt: at(2) }) }, { agent: agentSnapshot({ id: 'a', title: 'older', updatedAt: at(0) }) }],
      pageInfo: { hasMore: true, nextCursor: '2' },
    }
  })
  calls.fetchAgents.mockImplementationOnce(async () => ({
    entries: [{ agent: agentSnapshot({ id: 'a', title: 'newest', updatedAt: at(3) }) }],
    pageInfo: { hasMore: false, nextCursor: null },
  }))
  const stream = sessions.follow(signal)
  const baseline = await next(stream)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.entries.map(entry => [entry.native.id, entry.title]), [['a', 'newest'], ['b', 'paged']])
  publish({ kind: 'upsert', agent: agentSnapshot({ id: 'a', title: 'same time', updatedAt: at(3) }) })
  const frame = await next(stream)
  assert.deepEqual(frame.kind === 'upsert' && [frame.entry.native.id, frame.entry.title], ['a', 'same time'])
  publish({ kind: 'remove', agentId: 'a' })
  publish({ kind: 'upsert', agent: agentSnapshot({ id: 'a', title: 'back', updatedAt: at(0) }) })
  assert.deepEqual(await next(stream), { kind: 'remove', key: ref('a') })
  const back = await next(stream)
  assert.deepEqual(back.kind === 'upsert' && back.entry.title, 'back')
})

test('the official client satisfies the calls this provider makes', () => {
  expectTypeOf<ReturnType<typeof createHostClient>>().toExtend<PaseoClient>()
})

test('a lost connection resubscribes and replaces the view; an unavailable daemon keeps the last one', async () => {
  const { sessions, state, leases, failures, health, releasedAgents, observers } = setup()
  state.agents = [agentSnapshot()]
  const controller = new AbortController()
  const stream = sessions.follow(controller.signal)
  await next(stream)
  failures.push(new Error('connection refused'))
  leases[0]!.lost.abort()
  const waiting = next(stream)
  health.push({ state: 'online', generation: 2 })
  assert.equal((await waiting).kind, 'baseline')
  assert.equal(leases[0]!.released, 1)
  assert.equal(releasedAgents.mock.calls.length, 1)
  const ending = stream.next()
  controller.abort()
  assert.equal((await ending).done, true)
  assert.equal(leases[1]!.released, 1)
  assert.equal(observers.size, 0)
})

test('a subscription that cannot start ends the view with that error and releases the lease', async () => {
  const { sessions, calls, leases } = setup()
  const failure = new Error('client closed')
  calls.observeAgents.mockImplementationOnce(() => { throw failure })
  await assert.rejects(sessions.follow(signal).next(), failure)
  assert.equal(leases[0]!.released, 1)
})

test('a directory failure on a live connection ends the view with that error', async () => {
  const { sessions, calls, state } = setup()
  state.pageLimit = 1
  state.agents = [agentSnapshot({ id: 'a' }), agentSnapshot({ id: 'b' })]
  calls.fetchAgents.mockRejectedValueOnce(new Error('directory failed'))
  await assert.rejects(sessions.follow(signal).next(), /directory failed/)
})

test('creation opens the directory and creates an empty agent that claims the reserved id', async () => {
  const { sessions, calls, leases } = setup()
  const session = await sessions.create(reservation({ modeId: 'default' }), signal)
  assert.equal(session.claimedId, proposedId)
  assert.deepEqual(session.native, ref('agent-1'))
  assert.deepEqual(calls.openProject.mock.calls, [[cwd]])
  assert.deepEqual(calls.createAgent.mock.calls, [[{
    provider: 'claude', cwd, workspaceId: 'workspace-1', model: 'opus', modeId: 'default',
    idempotencyKey: 'oa-create:oa-1', metadata: { 'oa.sessionId': 'oa-1' },
  }]])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  assert.equal(leases[0]!.released, 1)
})

test('repeating one reservation returns the same agent and creates nothing new', async () => {
  const { sessions, state } = setup()
  const first = await sessions.create(reservation({ modelId: 'sonnet', modeId: 'default' }), signal)
  const again = await sessions.create(reservation({ modelId: 'sonnet', modeId: 'default' }), signal)
  assert.deepEqual(again.native, first.native)
  assert.equal(state.agents.length, 1)
  await assert.rejects(sessions.create(reservation({ modelId: 'opus', modeId: 'default' }), signal), failsWith('conflict'))
})

test('the daemon default mode is used when allowed and its absence refuses creation', async () => {
  const { sessions, state, calls } = setup()
  state.entries = [claudeSnapshot({ defaultModeId: 'default', models: [] })]
  await sessions.create(reservation(), signal)
  assert.deepEqual(calls.createAgent.mock.calls[0]![0].modeId, 'default')
  assert.equal('model' in calls.createAgent.mock.calls[0]![0], false)
  state.entries = [claudeSnapshot({ defaultModeId: null })]
  await assert.rejects(sessions.create(reservation(), signal), failsWith('invalid'))
})

const refusals = [
  ['plan mode', { modeId: 'plan' }, () => {}, 'invalid'],
  ['an unknown model', { modelId: 'gpt', modeId: 'default' }, () => {}, 'invalid'],
  ['a non-selectable model', { modelId: 'hidden', modeId: 'default' }, () => {}, 'invalid'],
  ['a disabled source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.entries = [claudeSnapshot({ enabled: false })]
  }, 'unsupported'],
  ['an absent source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => { state.entries = [] }, 'unsupported'],
  ['a loading source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.entries = [claudeSnapshot({ status: 'loading' })]
  }, 'offline'],
  ['a missing directory', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.workspace = null
    state.openError = { error: 'gone', errorCode: 'directory_not_found' }
  }, 'invalid'],
  ['a directory the daemon cannot open', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.workspace = null
  }, 'offline'],
] as const
for (const [label, patch, prepare, code] of refusals) {
  test(`${label} is refused before any agent is created`, async () => {
    const { sessions, state, calls, leases } = setup()
    prepare(state)
    await assert.rejects(sessions.create(reservation(patch), signal), failsWith(code))
    assert.equal(calls.createAgent.mock.calls.length, 0)
    assert.equal(leases[0]!.released, 1)
  })
}

test('an agent that does not carry the reserved id is a conflict', async () => {
  const { sessions, calls } = setup()
  calls.createAgent.mockResolvedValueOnce(agentSnapshot())
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), failsWith('conflict'))
})

test('an unknown creation outcome is reported as such and other failures pass through', async () => {
  const { sessions, calls } = setup()
  calls.createAgent.mockRejectedValueOnce(new Error('agent_request_outcome_unknown'))
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), failsWith('unknown-result'))
  const lost = new Error('connection closed')
  calls.createAgent.mockRejectedValueOnce(lost)
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), lost)
  calls.createAgent.mockRejectedValueOnce('closed')
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), (error: unknown) => error === 'closed')
})

test('cancellation after the directory opens never reaches creation', async () => {
  const { sessions, calls } = setup()
  const controller = new AbortController()
  calls.openProject.mockImplementationOnce(async () => {
    controller.abort()
    return { workspace: { id: 'workspace-1' }, error: null, errorCode: null }
  })
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), controller.signal), /aborted/)
  assert.equal(calls.createAgent.mock.calls.length, 0)
})

test('the first message is delivered once under the directory message id', async () => {
  const { sessions, state, calls, leases } = setup()
  state.agents = [agentSnapshot()]
  const receipt = await sessions.send(ref('agent-1'), prompt('hello', 'world'), messageId, signal)
  assert.deepEqual(receipt, { operationId, messageId, status: 'accepted' })
  assert.deepEqual(calls.sendAgentMessage.mock.calls, [['agent-1', 'hello\n\nworld', { messageId: 'message-1', activeTurnBehavior: 'interrupt' }]])
  assert.equal(calls.fetchAgentTimeline.mock.calls.length, 0)
  // The delivery started a turn, so the retry meets a running agent whose newest turn is this message.
  assert.equal(state.agents[0]!.status, 'running')
  assert.deepEqual(await sessions.send(ref('agent-1'), prompt('hello', 'world'), messageId, signal), receipt)
  assert.deepEqual(calls.fetchAgentTimeline.mock.calls, [['agent-1', { direction: 'tail', limit: 1, wholeTurns: true }]])
  assert.equal(state.deliveries.size, 1)
  await assert.rejects(sessions.send(ref('agent-1'), prompt('other'), messageId, signal), failsWith('conflict'))
  const another = brandString<MessageId>('message-2')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('next'), another, signal), failsWith('busy'))
  assert.equal(calls.sendAgentMessage.mock.calls.length, 3)
  assert.deepEqual(leases.map(lease => lease.released), [1, 1, 1, 1])
})

test('a busy turn is recognised as this message by either id the daemon records', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot({ status: 'running' })]
  state.deliveries.set('agent-1:message-1', 'hi')
  state.turns.set('agent-1', [
    { item: { type: 'assistant_message', text: 'working', messageId: 'message-1' } },
    { item: { type: 'user_message', text: 'hi', clientMessageId: 'message-1' } },
  ])
  assert.equal((await sessions.send(ref('agent-1'), prompt('hi'), messageId, signal)).status, 'accepted')
  state.turns.set('agent-1', [{ item: { type: 'user_message', text: 'hi', messageId: 'message-0', clientMessageId: 'message-0' } }])
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('busy'))
  // A reply may reuse the id. Only the user message shows this send started the turn.
  state.turns.set('agent-1', [{ item: { type: 'assistant_message', text: 'working', messageId: 'message-1' } }])
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('busy'))
  state.turns.delete('agent-1')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('busy'))
  assert.equal(calls.sendAgentMessage.mock.calls.length, 1)
})

for (const patch of [{ status: 'running' }, { status: 'initializing' }, {
  pendingPermissions: [{ id: 'p', provider: 'claude', name: 'Bash', kind: 'tool' }],
}] as const) {
  test(`a busy agent ${JSON.stringify(patch)} is never interrupted or queued`, async () => {
    const { sessions, state, calls } = setup()
    state.agents = [agentSnapshot(patch as Parameters<typeof agentSnapshot>[0])]
    await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('busy'))
    assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  })
}

test('delivery to a missing agent or another installation is not-found', async () => {
  const { sessions, calls } = setup()
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('not-found'))
  const other = brandString<InstanceId>('installation-2')
  await assert.rejects(sessions.send(ref('agent-1', other), prompt('hi'), messageId, signal), failsWith('not-found'))
  await assert.rejects(sessions.send({ ...ref('agent-1'), provider: brandString<ProviderKey>('builtin') }, prompt('hi'), messageId, signal),
    failsWith('not-found'))
  assert.equal(calls.fetchAgent.mock.calls.length, 1)
})

test('an unknown delivery outcome is reported, and cancellation before delivery sends nothing', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('agent_request_outcome_unknown')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('unknown-result'))
  state.deliveryFailure = undefined
  const controller = new AbortController()
  calls.fetchAgent.mockImplementationOnce(async () => {
    controller.abort()
    return { agent: agentSnapshot() }
  })
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, controller.signal), /aborted/)
  assert.equal(state.deliveries.size, 0)
})

test('the logical agent id is stable', () => {
  assert.equal(claudeCodeId, brandString<AgentId>('claude-code'))
})

test('a page request that fails because its connection was lost restarts the view quietly', async () => {
  const { sessions, state, calls, leases } = setup()
  state.pageLimit = 1
  state.agents = [agentSnapshot({ id: 'a' }), agentSnapshot({ id: 'b' })]
  calls.fetchAgents.mockImplementationOnce(async () => {
    leases[0]!.lost.abort()
    throw new Error('connection closed')
  })
  const baseline = await next(sessions.follow(signal))
  assert.equal(baseline.kind === 'baseline' && baseline.entries.length, 2)
  assert.equal(leases.length, 2)
})
