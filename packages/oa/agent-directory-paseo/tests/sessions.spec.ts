/** Session view, empty creation and first delivery against a structural daemon with the daemon's receipt rules. */
import assert from 'node:assert/strict'
import { expectTypeOf, test, vi } from 'vitest'
import type { createHostClient } from '@getpaseo/client/node'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Delivery, InstanceId, NativeFrame, NativeId, NativeRef, ProviderKey, Reservation } from '@openatelier/agent-contracts/host'
import type { CreateInput, MessageId, OperationId } from '@openatelier/agent-contracts/public'
import type { PaseoClient } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { ProfileStore } from '../src/profiles.ts'
import { PaseoOptions } from '../src/options.ts'
import { PaseoSessions, nativeSession } from '../src/sessions.ts'
import { carriesNothing } from '../../agent-directory/tests/support/extensions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, hostId, next, noLaunches, providerSnapshot, queuedItem, scripted, scriptedKey, type TurnRow, turnPage } from './fake-paseo.ts'

const instance = brandString<InstanceId>('installation-1')
const cwd = '/work/project'
const signal = new AbortController().signal
const proposedId = brandString<OaSessionId>('oa-1')
const operationId = brandString<OperationId>('operation-1')
const messageId = brandString<MessageId>('message-1')

function reservation(patch: Partial<CreateInput> = {}): Reservation {
  return { proposedId, resources: carriesNothing, input: { operationId, hostId, agentId: scripted.id, cwd, ...patch } }
}

function ref(id: string, owner: InstanceId = instance): NativeRef {
  return { provider: scriptedKey, instance: owner, id: brandString<NativeId>(id) }
}

function prompt(...texts: string[]): Delivery {
  return { operationId, prompt: texts.map(text => ({ type: 'text', text })) }
}

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const report = vi.fn()
  const options = new PaseoOptions(doubles.runtime, instance, scripted, noLaunches)
  const sessions = new PaseoSessions(doubles.runtime, instance, scripted, options, {
    launches: noLaunches, report: () => {}, claims: new Map(), agents: [scripted],
  })
  return { ...paseo, ...doubles, report, sessions, options }
}

function failsWith(code: string) {
  return (error: unknown) => error instanceof ProviderFailure && error.code === code
}

test('a daemon agent maps to the native view with its own id and recovery state', () => {
  const agent = agentSnapshot({
    title: 'Fix it', archivedAt: '2026-12-15T00:00:02.000Z', requiresAttention: true, metadata: { 'oa.sessionId': 'oa-9' },
  })
  assert.deepEqual(nativeSession(scripted, agent, instance, 'srv'), {
    native: ref('agent-1'), claimedId: 'agent-1', agentId: scripted.id, title: 'Fix it', cwd,
    updatedAt: Date.parse('2026-12-15T00:00:01.000Z'), lastPromptAt: Date.parse('2026-12-15T00:00:00.000Z'),
    archived: true, archivedAt: Date.parse('2026-12-15T00:00:02.000Z'), unread: true, reachable: true,
    status: 'idle', supplierId: 'official', modelId: 'opus', modeId: 'default', recovery: 'ready',
    segments: [{ id: 'oa-9/0', agentId: scripted.id, modelId: 'opus', suppliers: [{ supplierId: 'official', since: Date.parse('2026-12-15T00:00:00.000Z') }] }],
    actions: ['follow', 'earlier', 'search', 'follow-task', 'fork', 'rename', 'unarchive', 'mark-read'],
  })
  const bare = nativeSession(scripted, agentSnapshot({ model: null, currentModeId: null, metadata: { 'oa.sessionId': 7 } }), instance, 'srv')
  assert.deepEqual([bare?.title, 'claimedId' in bare!, 'modelId' in bare!, 'modeId' in bare!], ['', false, false, false])
})

test('an agent is under the one of the same daemon that opened it, and tells while it waits for what it started', () => {
  const shown = (patch: Parameters<typeof agentSnapshot>[0]) => {
    const { nativeParent, isAwaiting } = nativeSession(scripted, agentSnapshot(patch), instance, 'srv')!
    return [nativeParent, isAwaiting]
  }
  const under = (serverId?: string) => ({ labels: { 'paseo.parent-agent-id': 'agent-0', ...serverId === undefined ? {} : { 'paseo.parent-server-id': serverId } } })
  assert.deepEqual([shown({}), shown(under()), shown(under('srv')), shown(under('another'))], [
    [undefined, undefined], ['agent-0', undefined], ['agent-0', undefined], [undefined, undefined],
  ])
  assert.deepEqual([shown({ waitingOn: 1 }), shown({ backgroundWork: { count: 1 } }), shown({ waitingOn: 1, status: 'running' })].map(([, awaiting]) => awaiting), [
    true, true, undefined,
  ])
})

test('the time of the last message is the user\'s own, whatever else changes the agent', () => {
  const at = (minute: number) => `2026-12-15T00:0${String(minute)}:00.000Z`
  const shown = (patch: Parameters<typeof agentSnapshot>[0]) => (
    nativeSession(scripted, agentSnapshot({ createdAt: at(1), ...patch }), instance, 'srv')?.lastPromptAt
  )
  assert.equal(shown({ lastUserMessageAt: at(3), updatedAt: at(4) }), Date.parse(at(3)))
  assert.equal(shown({ lastUserMessageAt: at(3), updatedAt: at(9), title: 'Renamed', archivedAt: at(9) }), Date.parse(at(3)))
  // None sent yet, as in one taken over from the terminal.
  assert.equal(shown({ lastUserMessageAt: null, updatedAt: at(9) }), Date.parse(at(1)))
})

const reads = ['follow', 'earlier', 'search', 'follow-task', 'fork']
const writes = ['configure', 'move', 'send', 'cancel', 'respond', 'reconcile', 'queue']
const intoTurn = ['steer', 'interrupt']
const manages = ['stop-task', 'archive-task', 'rename', 'archive']

const states = [
  [{ status: 'initializing' }, 'running', 'ready', [...reads, ...writes, ...intoTurn, ...manages]],
  [{ status: 'running' }, 'running', 'ready', [...reads, ...writes, ...intoTurn, ...manages]],
  [{ status: 'error' }, 'error', 'ready', [...reads, ...writes, ...manages]],
  [{ pendingPermissions: [{ id: 'p', provider: scripted.provider, name: 'Bash', kind: 'tool' }] }, 'needs-input', 'ready', [...reads, ...writes, ...intoTurn, ...manages]],
  [{ status: 'closed', persistence: { provider: scripted.provider, sessionId: 's' } }, 'closed', 'requires-resume', [...reads, ...writes, ...manages]],
  [{ status: 'closed' }, 'closed', 'history-only', [...reads, ...manages]],
  [{ providerUnavailable: true }, 'idle', 'ready', [...reads, 'rename', 'archive']],
] as const
for (const [patch, status, recovery, actions] of states) {
  test(`${JSON.stringify(patch)} maps to ${status}, ${recovery}`, () => {
    const session = nativeSession(scripted, agentSnapshot(patch as Parameters<typeof agentSnapshot>[0]), instance, 'srv')
    assert.deepEqual([session?.status, session?.recovery, session?.actions], [status, recovery, actions])
  })
}

for (const patch of [{ provider: 'codex' }, { internal: true }, { background: true }] as const) {
  test(`${JSON.stringify(patch)} is not offered`, () => {
    assert.equal(nativeSession(scripted, agentSnapshot(patch), instance, 'srv'), undefined)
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
  // The failure goes out where it is checked; the view lets go right after.
  await new Promise(resolve => setImmediate(resolve))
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
  assert.deepEqual(session.native, ref(proposedId))
  assert.deepEqual(calls.openProject.mock.calls, [[cwd]])
  assert.deepEqual(calls.createAgent.mock.calls, [[{
    agentId: proposedId, provider: scripted.provider, cwd, workspaceId: 'workspace-1', model: 'opus', modeId: 'default',
    idempotencyKey: 'oa-create:oa-1', metadata: { 'oa.sessionId': 'oa-1', 'oa.chosenMode': 'default', 'oa.launch': { pluginIds: [], mcpServerIds: [], directories: [] } },
  }]])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  assert.equal(leases[0]!.released, 1)
})

test('a profile never supplies a system prompt at launch or during live configuration', async () => {
  const { calls, sessions, options, runtime } = setup()
  const entry = { id: 'review', provider: scripted.provider, model: 'sonnet', modeId: 'default', name: 'Review', systemPrompt: '  review  ' }
  const config = { agentProfiles: [entry] }
  const client = { getDaemonConfig: async () => ({ config }), patchDaemonConfig: async () => ({ config }) }
  const store = new ProfileStore({ ...runtime, acquire: async signal => ({ ...await runtime.acquire(signal), client }) })
  const profile = (await store.access({ kind: 'list' }, { resolve: async () => assert.fail(), controls: async () => [] }, signal))[0]!
  calls.getDaemonConfig.mockResolvedValue({ requestId: 'profile', config })
  const session = await sessions.create(reservation({ profile, modelId: 'sonnet', modeId: 'default' }), signal)
  assert.equal('systemPrompt' in calls.createAgent.mock.calls[0]![0], false)
  await options.applyProfile(session.native, profile, signal)
  assert.deepEqual(calls.applyAgentConfig.mock.calls, [[proposedId, { modelId: 'sonnet', modeId: 'default' }, { expectedProvider: scripted.provider }]])
  entry.provider = 'personal'
  await assert.rejects(options.applyProfile(session.native, profile, signal), failsWith('conflict'))
  await assert.rejects(sessions.create(reservation({ profile }), signal), failsWith('conflict'))
  assert.equal(calls.createAgent.mock.calls.length, 1)
  assert.equal(calls.applyAgentConfig.mock.calls.length, 1)
})

test('repeating one reservation returns the same agent and creates nothing new', async () => {
  const { sessions, state } = setup()
  const first = await sessions.create(reservation({ modelId: 'sonnet', modeId: 'default' }), signal)
  const again = await sessions.create(reservation({ modelId: 'sonnet', modeId: 'default' }), signal)
  assert.deepEqual(again.native, first.native)
  assert.equal(state.agents.length, 1)
  await assert.rejects(sessions.create(reservation({ modelId: 'opus', modeId: 'default' }), signal), failsWith('conflict'))
})

test('creation follows the daemon defaults for permission and model, and needs both offered', async () => {
  const { sessions, state, calls } = setup()
  const modes = [{ id: 'plan', label: 'Plan Mode' }, { id: 'default', label: 'Always Ask' }, { id: 'auto', label: 'Auto mode' }]
  state.entries = [providerSnapshot({ defaultModeId: 'auto', modes })]
  await sessions.create(reservation(), signal)
  assert.deepEqual([calls.createAgent.mock.calls[0]![0].model, calls.createAgent.mock.calls[0]![0].modeId], ['opus', 'auto'])
  state.entries = [providerSnapshot({ defaultModeId: 'auto', modes: [] })]
  await assert.rejects(sessions.create(reservation(), signal), failsWith('invalid'))
  const hiddenDefault = [{ provider: scripted.provider, id: 'hidden', label: 'Hidden', isDefault: true, isSelectable: false }]
  const noDefaults = [
    providerSnapshot({ defaultModeId: 'default', models: [] }),
    providerSnapshot({ defaultModeId: 'default', models: undefined }),
    providerSnapshot({ defaultModeId: 'default', models: hiddenDefault }),
    providerSnapshot({ defaultModeId: 'default', models: [{ provider: scripted.provider, id: 'sonnet', label: 'Sonnet' }] }),
  ]
  for (const entry of noDefaults) {
    state.entries = [entry]
    await assert.rejects(sessions.create(reservation(), signal), failsWith('invalid'))
  }
  // An explicit choice of a selectable model that is not the default stays allowed.
  await sessions.create({ ...reservation({ modelId: 'sonnet' }), proposedId: brandString<OaSessionId>('oa-2') }, signal)
  assert.equal(calls.createAgent.mock.calls.length, 2)
  assert.equal(calls.openProject.mock.calls.length, 2)
})

test('a first message sent while the daemon still looks at the directory is not refused', async () => {
  const { sessions, state, calls } = setup()
  state.entries = [providerSnapshot({ status: 'loading', models: undefined, modes: undefined })]
  state.loaded = [providerSnapshot()]
  await sessions.create(reservation({ config: [{ configId: 'plan_mode', value: true }] }), signal)
  assert.equal(calls.createAgent.mock.calls[0]?.[0].modeId, 'plan')
})

const refusals = [
  ['an unknown mode', { modeId: 'nope' }, () => {}, 'invalid'],
  ['an unknown model', { modelId: 'gpt', modeId: 'default' }, () => {}, 'invalid'],
  ['a non-selectable model', { modelId: 'hidden', modeId: 'default' }, () => {}, 'invalid'],
  ['a disabled source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.entries = [providerSnapshot({ enabled: false })]
  }, 'unsupported'],
  ['an absent source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => { state.entries = [] }, 'unsupported'],
  ['a loading source', { modeId: 'default' }, (state: ReturnType<typeof fakePaseo>['state']) => {
    state.entries = [providerSnapshot({ status: 'loading' })]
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

test('a creation the daemon may have taken is unknown, and only its own refusal keeps its meaning', async () => {
  const { sessions, calls } = setup()
  calls.createAgent.mockRejectedValueOnce(new Error('agent_request_outcome_unknown'))
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), failsWith('unknown-result'))
  for (const failure of [new Error('connection closed'), 'closed']) {
    calls.createAgent.mockRejectedValueOnce(failure)
    await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal),
      (error: unknown) => error instanceof ProviderFailure && error.code === 'unknown-result' && error.cause === failure)
  }
  calls.createAgent.mockRejectedValueOnce(new Error('agent_request_key_conflict'))
  await assert.rejects(sessions.create(reservation({ modeId: 'default' }), signal), failsWith('conflict'))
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
  pendingPermissions: [{ id: 'p', provider: scripted.provider, name: 'Bash', kind: 'tool' }],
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

const second = brandString<MessageId>('message-2')

test('two messages that both find the agent idle never both go out', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  const looked = Promise.withResolvers<{ agent: ReturnType<typeof agentSnapshot> }>()
  calls.fetchAgent.mockReturnValueOnce(looked.promise)
  const first = sessions.send(ref('agent-1'), prompt('one'), messageId, signal)
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  await assert.rejects(sessions.send(ref('agent-1'), prompt('three'), brandString<MessageId>('message-3'), signal), failsWith('busy'))
  // Refused on the spot, before anything is asked of the daemon.
  assert.equal(calls.fetchAgentTimeline.mock.calls.length, 0)
  looked.resolve({ agent: agentSnapshot() })
  assert.equal((await first).status, 'accepted')
  assert.deepEqual(calls.sendAgentMessage.mock.calls.map(([, text]) => text), ['one'])
})

test('a delivery lost in transit holds the agent until its own retry is answered', async () => {
  const { sessions, state } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'unknown-result' && error.cause === state.deliveryFailure)
  state.deliveryFailure = undefined
  // The daemon shows nothing of it, and the agent looks idle: another message would still risk replacing it.
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  assert.equal((await sessions.send(ref('agent-1'), prompt('one'), messageId, signal)).status, 'accepted')
  state.agents[0]!.status = 'idle'
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), second, signal)).status, 'accepted')
  assert.deepEqual([...state.deliveries.keys()], ['agent-1:message-1', 'agent-1:message-2'])
})

test('a delivery that arrives late is recognised from the history, and only then frees the agent', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  const deliver = calls.sendAgentMessage.getMockImplementation()!
  calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
    await deliver(...args)
    throw new Error('acknowledgement lost')
  })
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  // The history shows it arrived, so the running turn is what refuses the next message.
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  state.agents[0]!.status = 'idle'
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), second, signal)).status, 'accepted')
  assert.equal(calls.sendAgentMessage.mock.calls.length, 2)
})

test('a lost connection during delivery is an unknown outcome, and a refusal by the daemon frees the agent', async () => {
  const { sessions, state, calls, leases } = setup()
  state.agents = [agentSnapshot()]
  calls.sendAgentMessage.mockImplementationOnce(async () => {
    leases[0]!.lost.abort()
    throw new Error('closed')
  })
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.deliveries.set('agent-1:message-1', 'other')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('conflict'))
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), second, signal)).status, 'accepted')
})

test('a first page or a later one that arrives after the connection was lost publishes nothing from it', async () => {
  for (const pending of ['ready', 'page'] as const) {
    const { sessions, state, calls, leases } = setup()
    state.agents = [agentSnapshot({ id: 'a' }), agentSnapshot({ id: 'b' })]
    state.pageLimit = 1
    const answer = Promise.withResolvers<undefined>()
    if (pending === 'ready') {
      const observe = calls.observeAgents.getMockImplementation()!
      calls.observeAgents.mockImplementationOnce((query) => {
        const subscription = observe(query)
        return { ...subscription, ready: answer.promise.then(() => subscription.ready) }
      })
    } else {
      const fetch = calls.fetchAgents.getMockImplementation()!
      calls.fetchAgents.mockImplementationOnce(async (query) => {
        await answer.promise
        return fetch(query)
      })
    }
    const stream = sessions.follow(signal)
    const frame = next(stream)
    await new Promise(resolve => setImmediate(resolve))
    leases[0]!.lost.abort()
    state.agents[0]!.title = 'from the new connection'
    answer.resolve(undefined)
    const baseline = await frame
    assert.deepEqual(baseline.kind === 'baseline' && baseline.entries.map(entry => entry.title), ['from the new connection', ''])
    assert.equal(leases.length, 2)
    assert.equal(leases[0]!.released, 1)
  }
})

test('a write whose connection is lost while it is checked asks nothing more of that connection', async () => {
  const { sessions, state, calls, leases } = setup()
  state.agents = [agentSnapshot()]
  for (const [step, write] of [['fetchAgent', 'send'], ['openProject', 'create']] as const) {
    const answer = Promise.withResolvers<undefined>()
    const original = calls[step].getMockImplementation()!
    calls[step].mockImplementationOnce(async (argument: string) => {
      await answer.promise
      return original(argument) as never
    })
    const pending = write === 'send'
      ? sessions.send(ref('agent-1'), prompt('hi'), messageId, signal)
      : sessions.create(reservation({ modeId: 'default' }), signal)
    await new Promise(resolve => setImmediate(resolve))
    leases.at(-1)!.lost.abort()
    answer.resolve(undefined)
    await assert.rejects(pending, failsWith('offline'))
  }
  assert.equal(calls.sendAgentMessage.mock.calls.length + calls.createAgent.mock.calls.length, 0)
  assert.ok(leases.every(lease => lease.released === 1))
})

test('a lease already lost when it is handed out is released at once and the view waits for the daemon', async () => {
  const { sessions, acquire, health, calls, leases } = setup()
  const handOut = acquire.getMockImplementation()!
  acquire.mockImplementationOnce(async (signal: AbortSignal) => {
    const lease = await handOut(signal)
    leases[0]!.lost.abort()
    return lease
  })
  const stream = sessions.follow(signal)
  const waiting = next(stream)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(leases[0]!.released, 1)
  assert.equal(calls.observeAgents.mock.calls.length, 0)
  health.push({ state: 'online', generation: 2 })
  assert.equal((await waiting).kind, 'baseline')
})

test('a retry whose connection is lost while its own turn is looked up is not delivered', async () => {
  const { sessions, state, calls, leases } = setup()
  state.agents = [agentSnapshot({ status: 'running' })]
  state.turns.set('agent-1', [{ item: { type: 'user_message', text: 'hi', messageId: 'message-1' } }])
  const looked = Promise.withResolvers<undefined>()
  const lookUp = calls.fetchAgentTimeline.getMockImplementation()!
  calls.fetchAgentTimeline.mockImplementationOnce(async (...args) => {
    await looked.promise
    return lookUp(...args)
  })
  const sending = sessions.send(ref('agent-1'), prompt('hi'), messageId, signal)
  await new Promise(resolve => setImmediate(resolve))
  leases[0]!.lost.abort()
  looked.resolve(undefined)
  await assert.rejects(sending, failsWith('offline'))
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
})

test('a lookup answered after its connection was lost reports offline, not what the late answer says', async () => {
  for (const step of ['fetchAgent', 'fetchAgentTimeline', 'openProject'] as const) {
    const { sessions, state, calls, leases } = setup()
    state.agents = [agentSnapshot({ status: step === 'fetchAgentTimeline' ? 'running' : 'idle' })]
    const answered = Promise.withResolvers<undefined>()
    const late = {
      fetchAgent: () => { state.agents = [] },
      fetchAgentTimeline: () => { state.turns.set('agent-1', []) },
      openProject: () => { state.workspace = null; state.openError = { error: 'gone', errorCode: 'directory_not_found' } },
    }
    const original = calls[step].getMockImplementation()!
    calls[step].mockImplementationOnce(async (argument: string) => {
      await answered.promise
      late[step]()
      return original(argument, { direction: 'tail', limit: 1, wholeTurns: true }) as never
    })
    const pending = step === 'openProject'
      ? sessions.create(reservation({ modeId: 'default' }), signal)
      : sessions.send(ref('agent-1'), prompt('hi'), messageId, signal)
    await tick()
    leases[0]!.lost.abort()
    answered.resolve(undefined)
    await assert.rejects(pending, failsWith('offline'), step)
  }
})

test('a delivery the daemon answered stays accepted and frees the agent even when the connection drops right after; a lost answer keeps it held', async () => {
  const claimsOf = (sessions: PaseoSessions) => sessions['claims']
  for (const answer of ['answered', 'dropped'] as const) {
    const { sessions, state, calls, leases } = setup()
    state.agents = [agentSnapshot()]
    const deliver = calls.sendAgentMessage.getMockImplementation()!
    calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
      const result = await deliver(...args)
      // The connection is lost after the daemon answered, before the provider resumes.
      leases[0]!.lost.abort()
      if (answer === 'dropped') throw new Error('socket closed')
      return result
    })
    const sending = sessions.send(ref('agent-1'), prompt('hi'), messageId, signal)
    if (answer === 'answered') {
      assert.equal((await sending).status, 'accepted')
      assert.equal(claimsOf(sessions).size, 0)
    } else {
      await assert.rejects(sending, failsWith('unknown-result'))
      assert.equal(claimsOf(sessions).size, 1)
    }
  }
})

test('a send refused before delivery has sent nothing: every refusal code comes before the daemon is given the message', async () => {
  const refusals: [string, (doubles: ReturnType<typeof setup>) => void, NativeRef][] = [
    ['busy', ({ state }) => { state.agents = [agentSnapshot({ status: 'running' })] }, ref('agent-1')],
    ['offline', ({ leases, calls }) => {
      const fetch = calls.fetchAgent.getMockImplementation()!
      calls.fetchAgent.mockImplementationOnce(async (id: string) => { leases[0]!.lost.abort(); return fetch(id) })
    }, ref('agent-1')],
    ['not-found', ({ state }) => { state.agents = [] }, ref('agent-1')],
    ['not-found', () => {}, ref('agent-1', brandString<InstanceId>('installation-2'))],
  ]
  for (const [code, arrange, target] of refusals) {
    const doubles = setup()
    doubles.state.agents = [agentSnapshot()]
    arrange(doubles)
    await assert.rejects(doubles.sessions.send(target, prompt('hi'), messageId, signal), failsWith(code), code)
    assert.equal(doubles.calls.sendAgentMessage.mock.calls.length, 0, code)
  }
})

const tick = () => new Promise(resolve => setImmediate(resolve))
const third = brandString<MessageId>('message-3')

test('while a new message checks the history for the held one, even its own retry is refused', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.deliveryFailure = undefined
  const looked = Promise.withResolvers<undefined>()
  const lookUp = calls.fetchAgentTimeline.getMockImplementation()!
  calls.fetchAgentTimeline.mockImplementationOnce(async (...args) => {
    await looked.promise
    return lookUp(...args)
  })
  const first = sessions.send(ref('agent-1'), prompt('two'), second, signal)
  await tick()
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  looked.resolve(undefined)
  await assert.rejects(first, failsWith('busy'))
  assert.equal(calls.sendAgentMessage.mock.calls.length, 1)
  // The held message still holds: only its own retry goes out.
  assert.equal((await sessions.send(ref('agent-1'), prompt('one'), messageId, signal)).status, 'accepted')
})

test('a confirmed delivery stays confirmed when an earlier attempt of it fails late', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  const late = Promise.withResolvers<never>()
  calls.sendAgentMessage.mockReturnValueOnce(late.promise)
  const first = sessions.send(ref('agent-1'), prompt('one'), messageId, signal)
  await tick()
  state.agents[0]!.status = 'idle'
  assert.equal((await sessions.send(ref('agent-1'), prompt('one'), messageId, signal)).status, 'accepted')
  late.reject(new Error('socket closed'))
  await assert.rejects(first, failsWith('unknown-result'))
  state.agents[0]!.status = 'idle'
  state.turns.delete('agent-1')
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), second, signal)).status, 'accepted')
})

test('a held message found in the history is released, so a running turn alone refuses the next one', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  const deliver = calls.sendAgentMessage.getMockImplementation()!
  calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
    await deliver(...args)
    throw new Error('acknowledgement lost')
  })
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  // Later the turn ends and newer history hides the message: nothing holds the agent any more.
  state.agents[0]!.status = 'idle'
  state.turns.delete('agent-1')
  assert.equal((await sessions.send(ref('agent-1'), prompt('three'), third, signal)).status, 'accepted')
})

test('a history check whose connection is lost asks nothing more of it', async () => {
  const { sessions, state, calls, leases } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.deliveryFailure = undefined
  const looked = Promise.withResolvers<undefined>()
  calls.fetchAgentTimeline.mockImplementationOnce(async () => {
    await looked.promise
    return turnPage([{ item: { type: 'user_message', text: 'one', messageId: 'message-1' } }])
  })
  const pending = sessions.send(ref('agent-1'), prompt('two'), second, signal)
  await tick()
  leases.at(-1)!.lost.abort()
  looked.resolve(undefined)
  await assert.rejects(pending, failsWith('offline'))
  assert.equal(calls.fetchAgent.mock.calls.length, 1)
})

test('a held message retried during the history check keeps the agent, whether its retry is in flight or answered', async () => {
  for (const retry of ['in flight', 'answered'] as const) {
    const { sessions, state, calls } = setup()
    state.agents = [agentSnapshot()]
    state.deliveryFailure = new Error('socket closed')
    await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
    state.deliveryFailure = undefined
    const looked = Promise.withResolvers<undefined>()
    calls.fetchAgentTimeline.mockImplementationOnce(async () => {
      await looked.promise
      return turnPage([{ item: { type: 'user_message', text: 'one', messageId: 'message-1' } }])
    })
    const delivering = Promise.withResolvers<undefined>()
    const deliver = calls.sendAgentMessage.getMockImplementation()!
    if (retry === 'in flight') {
      calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
        await delivering.promise
        return deliver(...args)
      })
    }
    const next = sessions.send(ref('agent-1'), prompt('two'), second, signal)
    await tick()
    const again = sessions.send(ref('agent-1'), prompt('one'), messageId, signal)
    await tick()
    if (retry === 'answered') {
      assert.equal((await again).status, 'accepted')
    }
    looked.resolve(undefined)
    await assert.rejects(next, failsWith('busy'))
    delivering.resolve(undefined)
    assert.equal((await again).status, 'accepted')
    assert.deepEqual(calls.sendAgentMessage.mock.calls.map(([, text]) => text), ['one', 'one'])
  }
})

test('a history check that comes back after the held message was released and a third one claimed the agent gives way', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.deliveryFailure = undefined
  const looked = Promise.withResolvers<undefined>()
  calls.fetchAgentTimeline.mockImplementationOnce(async () => {
    await looked.promise
    return turnPage([{ item: { type: 'user_message', text: 'one', messageId: 'message-1' } }])
  })
  const next = sessions.send(ref('agent-1'), prompt('two'), second, signal)
  await tick()
  // The held message's own retry is answered and its turn ends, which frees the agent.
  assert.equal((await sessions.send(ref('agent-1'), prompt('one'), messageId, signal)).status, 'accepted')
  state.agents[0]!.status = 'idle'
  const delivering = Promise.withResolvers<undefined>()
  const deliver = calls.sendAgentMessage.getMockImplementation()!
  calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
    await delivering.promise
    return deliver(...args)
  })
  const last = sessions.send(ref('agent-1'), prompt('three'), third, signal)
  await tick()
  looked.resolve(undefined)
  await assert.rejects(next, failsWith('busy'))
  delivering.resolve(undefined)
  assert.equal((await last).status, 'accepted')
  assert.deepEqual(calls.sendAgentMessage.mock.calls.map(([, text]) => text), ['one', 'one', 'three'])
})

test('a history check that finds nothing can be repeated, and passes once the held message shows up', async () => {
  const { sessions, state } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.deliveryFailure = undefined
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  // The daemon took the first message late, and its turn is over by now.
  state.turns.set('agent-1', [{ item: { type: 'user_message', text: 'one', messageId: 'message-1' } }])
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), second, signal)).status, 'accepted')
})

test('a retry of the new message is refused while its first attempt checks the history, even when the check would pass', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot()]
  const deliver = calls.sendAgentMessage.getMockImplementation()!
  calls.sendAgentMessage.mockImplementationOnce(async (...args) => {
    await deliver(...args)
    throw new Error('acknowledgement lost')
  })
  await assert.rejects(sessions.send(ref('agent-1'), prompt('one'), messageId, signal), failsWith('unknown-result'))
  state.agents[0]!.status = 'idle'
  const looked = Promise.withResolvers<undefined>()
  const lookUp = calls.fetchAgentTimeline.getMockImplementation()!
  calls.fetchAgentTimeline.mockImplementationOnce(async (...args) => {
    await looked.promise
    return lookUp(...args)
  })
  const first = sessions.send(ref('agent-1'), prompt('two'), second, signal)
  await tick()
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), second, signal), failsWith('busy'))
  looked.resolve(undefined)
  assert.equal((await first).status, 'accepted')
  assert.deepEqual(calls.sendAgentMessage.mock.calls.map(([, text]) => text), ['one', 'two'])
})

test('a message of unknown outcome is found in the history, stays unknown while it may still arrive, including after a restart', async () => {
  const { sessions, state, calls, runtime } = setup()
  state.agents = [agentSnapshot()]
  state.deliveryFailure = new Error('socket closed')
  await assert.rejects(sessions.send(ref('agent-1'), prompt('hi'), messageId, signal), failsWith('unknown-result'))
  assert.equal(await sessions.reconcile(ref('agent-1'), messageId, signal), 'unknown')
  const restarted = new PaseoSessions(
    runtime, instance, scripted, new PaseoOptions(runtime, instance, scripted, noLaunches),
    { launches: noLaunches, report: () => {}, claims: new Map(), agents: [scripted] },
  )
  assert.equal(await restarted.reconcile(ref('agent-1'), messageId, signal), 'unknown')
  state.turns.set('agent-1', [{ item: { type: 'user_message', text: 'hi', messageId } }])
  assert.equal(await sessions.reconcile(ref('agent-1'), messageId, signal), 'accepted')
  assert.equal(calls.sendAgentMessage.mock.calls.length, 1)
  await assert.rejects(sessions.reconcile(ref('agent-1', brandString<InstanceId>('other')), messageId, signal), failsWith('not-found'))
})

test('reconciliation follows earlier pages by client message id without sending', async () => {
  const { sessions, calls } = setup()
  const page = turnPage(Array.from({ length: 201 }, () => ({ item: { type: 'assistant_message', text: 'later' } })))
  calls.fetchAgentTimeline.mockResolvedValueOnce({ ...page, hasOlder: true, entries: page.entries.slice(1) })
    .mockResolvedValueOnce(turnPage([{ item: { type: 'user_message', text: 'hi', messageId: 'server', clientMessageId: messageId } }]))
  assert.equal(await sessions.reconcile(ref('agent-1'), messageId, signal), 'accepted')
  assert.equal(calls.fetchAgentTimeline.mock.lastCall?.[1].direction, 'before')
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
})

test('a message for a busy agent joins or replaces the turn as asked, and one the daemon holds has arrived', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot({ status: 'running' })]
  for (const whenBusy of ['steer', 'interrupt'] as const) {
    const id = brandString<MessageId>(whenBusy)
    assert.equal((await sessions.send(ref('agent-1'), { ...prompt(whenBusy), whenBusy }, id, signal)).status, 'accepted')
    assert.deepEqual(calls.sendAgentMessage.mock.lastCall?.[2], { messageId: whenBusy, activeTurnBehavior: whenBusy })
  }
  state.queue.items = [queuedItem(messageId)]
  assert.equal(await sessions.reconcile(ref('agent-1'), messageId, signal), 'accepted')
})

const asked = { item: { type: 'user_message' as const, text: 'one', messageId: 'message-0' } }
const systemError = (code: string) => ({ item: { type: 'assistant_message' as const, text: `[System Error] No.\n\ncode: ${code}` } })

test('a message after a turn that failed for its sign-in, key or allowance goes to a new process of the same agent', async () => {
  for (const code of ['refused', 'used-up']) {
    const { sessions, state, calls } = setup()
    state.agents = [agentSnapshot({ status: 'error', lastError: 'No.' })]
    state.turns.set('agent-1', [asked, systemError(code)])
    // Messages held by a stop stay in the daemon's queue, which starting anew does not touch.
    state.queue.items = [queuedItem(second, { held: true })]
    state.queue.held = true
    assert.equal((await sessions.send(ref('agent-1'), prompt('two'), messageId, signal)).status, 'accepted')
    assert.deepEqual(calls.refreshAgent.mock.calls, [['agent-1']])
    assert.ok(calls.refreshAgent.mock.invocationCallOrder[0]! < calls.sendAgentMessage.mock.invocationCallOrder[0]!)
    assert.equal(calls.sendAgentMessage.mock.calls.length, 1)
  }
})

test('two requests at once after such a failure start one new process, and the second does not cut off the turn of the first', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot({ status: 'error', lastError: 'No.' })]
  state.turns.set('agent-1', [asked, systemError('refused')])
  const order: string[] = []
  calls.refreshAgent.mockImplementation(async () => { order.push('anew') })
  // As the daemon does: the failure stays shown until the new turn has started, and then the message is answered for.
  calls.sendAgentMessage.mockImplementation(async () => {
    order.push('message')
    await new Promise(resolve => setTimeout(resolve, 20))
    state.agents = [agentSnapshot({ status: 'running' })]
    return {}
  })
  await Promise.allSettled([
    sessions.send(ref('agent-1'), prompt('two'), messageId, signal), sessions.send(ref('agent-1'), { ...prompt('three'), whenBusy: 'steer' }, second, signal),
  ])
  assert.deepEqual(order, ['anew', 'message'])
})

test('nothing else has an agent start anew: another failure, a later turn, a process that is gone, a turn or a message under way', async () => {
  const failed = { status: 'error', lastError: 'No.' } as const
  const refused = [asked, systemError('refused')]
  const cases: [string, Partial<ReturnType<typeof agentSnapshot>>, TurnRow[], ReturnType<typeof queuedItem>[]][] = [
    ['another failure', failed, [asked, systemError('overloaded')], []],
    ['a failure of a turn before the newest', failed, [...refused, asked], []],
    ['no failure since', { status: 'idle' }, refused, []],
    ['a closed agent', { ...failed, status: 'closed' }, refused, []],
    ['a message the daemon is about to send', failed, refused, [queuedItem(second)]],
  ]
  for (const [name, patch, turns, waiting] of cases) {
    const { sessions, state, calls } = setup()
    state.agents = [agentSnapshot(patch)]
    state.turns.set('agent-1', turns)
    state.queue.items = waiting
    assert.equal((await sessions.send(ref('agent-1'), prompt('two'), messageId, signal)).status, 'accepted', name)
    assert.equal(calls.refreshAgent.mock.calls.length, 0, name)
  }
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot({ status: 'running', lastError: 'No.' })]
  state.turns.set('agent-1', refused)
  await sessions.send(ref('agent-1'), { ...prompt('two'), whenBusy: 'steer' }, messageId, signal)
  assert.equal(calls.refreshAgent.mock.calls.length, 0)
})

test('an agent that did not start anew was given no message, and the next try gives it once', async () => {
  const { sessions, state, calls } = setup()
  state.agents = [agentSnapshot({ status: 'error', lastError: 'No.' })]
  state.turns.set('agent-1', [asked, systemError('refused')])
  calls.refreshAgent.mockRejectedValueOnce(new Error('command not found'))
  await assert.rejects(sessions.send(ref('agent-1'), prompt('two'), messageId, signal), (error: unknown) => (
    error instanceof ProviderFailure && error.code === 'offline' && error.reason === 'command not found'))
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  assert.equal((await sessions.send(ref('agent-1'), prompt('two'), messageId, signal)).status, 'accepted')
  assert.equal(calls.sendAgentMessage.mock.calls.length, 1)
})
