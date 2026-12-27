/** A conversation list stays visible until a complete replacement is ready. */
import { agentSnapshot, createBackendError, createFakeBackend, type SnapshotOf } from '@openatelier/backend-client/testing'
import type { AgentSnapshotPayload } from '@openatelier/backend-contract'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createConversations, entryOf } from '../src/client/directory/conversations.ts'

const before = '2026-01-01T09:00:00.000Z'
const after = '2026-01-01T10:00:00.000Z'
const newer = agentSnapshot({ id: 'a', title: 'Latest', updatedAt: after })
const older = agentSnapshot({ id: 'a', title: 'Old', updatedAt: before })

function page(agents: AgentSnapshotPayload[], nextCursor: string | null = null): SnapshotOf<'agents.watch'> {
  return {
    requestId: 'request', subscriptionId: 'subscription', entries: agents.map(agent => ({ agent, project: null })),
    pageInfo: { hasMore: !!nextCursor, nextCursor, prevCursor: null },
  }
}

function setup(first: SnapshotOf<'agents.watch'>) {
  const fake = createFakeBackend()
  fake.answerWatch('agents.watch', () => first)
  fake.answer('agents.list', () => first)
  fake.answer('agents.history', () => page([]))
  const controller = new AbortController()
  const list = createConversations(fake.backend.host(fake.hostId), controller.signal)
  onTestFinished(() => { controller.abort() })
  const current = () => list.agents.getSnapshot()
  const ready = () => vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('ready') })
  return { fake, list, current, ready, controller }
}

describe('conversation snapshots', () => {
  it('publishes all 450 conversations at once and replays changes from both page requests', async () => {
    const agents = Array.from({ length: 450 }, (_, index) => agentSnapshot({ id: String(index), updatedAt: before }))
    const { fake, list, current, ready } = setup(page(agents.slice(0, 200), 'second'))
    const middle = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    const last = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answer('agents.list', query => query?.page?.cursor === 'second' ? middle.promise : last.promise)
    const published: number[] = []
    list.agents.subscribe(() => published.push(current().size))
    await vi.waitFor(() => { expect(fake.requests('agents.list')).toHaveLength(1) })
    const watch = fake.watches('agents.watch')[0]!
    expect(watch.args).toEqual([{ filter: { includeArchived: true }, page: { limit: 200 } }])
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: { ...newer, id: '449' } } })
    middle.resolve(page(agents.slice(200, 400), 'last'))
    await vi.waitFor(() => { expect(fake.requests('agents.list')).toHaveLength(2) })
    expect(fake.requests('agents.list').map(call => call.args)).toEqual(['second', 'last'].map(cursor => [
      { filter: { includeArchived: true }, page: { limit: 200, cursor } },
    ]))
    expect(list.phase.getSnapshot()).toBe('loading')
    expect(current().size).toBe(0)
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: '3' } })
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: newer } })
    // Let the async iterator deliver both updates while the last page is still outstanding.
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(published).toEqual([])
    last.resolve(page(agents.slice(400)))
    await ready()
    expect(published).toEqual([450])
    expect(current().get('449')?.title).toBe('Latest')
    expect(current().get('a')).toEqual(newer)
    expect(current().has('3')).toBe(false)
  })

  it('immediately accepts a created agent and ignores older pages, live changes and imports', async () => {
    const { fake, list, current, ready } = setup(page([older], 'next'))
    const last = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answer('agents.list', () => last.promise)
    await vi.waitFor(() => { expect(fake.requests('agents.list')).toHaveLength(1) })
    list.put(newer)
    expect(current().get('a')).toBe(newer)
    last.resolve(page([older]))
    await ready()
    const watch = fake.watches('agents.watch')[0]!
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: older } })
    list.put(older)
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: { ...newer, id: 'b' } } })
    await vi.waitFor(() => { expect(current().has('b')).toBe(true) })
    expect(current().get('a')).toEqual(newer)
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: 'a' } })
    await vi.waitFor(() => { expect(current().has('a')).toBe(false) })
  })

  it('keeps a local creation made before the first snapshot and ignores late pages after disposal', async () => {
    const { fake, list, current, ready, controller } = setup(page([]))
    list.put(newer)
    await ready()
    expect(current().get('a')).toEqual(newer)
    const last = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answer('agents.list', () => last.promise)
    fake.watches('agents.watch')[0]!.snapshot(page([older], 'tail'))
    await vi.waitFor(() => { expect(fake.requests('agents.list')).toHaveLength(1) })
    controller.abort()
    last.resolve(page([{ ...older, id: 'late' }]))
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect([...current().values()]).toEqual([newer])
  })

  it('keeps archived snapshots and excludes internal and background conversations on every path', async () => {
    const archived = { ...newer, archivedAt: after }
    const hidden = { ...older, id: 'hidden', internal: true }
    const background = { ...older, id: 'other', background: true }
    const { fake, list, ready, current } = setup(page([archived, hidden, background]))
    await ready()
    list.put(hidden)
    list.put(background)
    expect([...current().values()]).toEqual([archived])
    fake.watches('agents.watch')[0]!.update({ type: 'agent_update', payload: { kind: 'upsert', agent: { ...newer, background: true } } })
    await vi.waitFor(() => { expect(current().size).toBe(0) })
  })

  it('retains the last good list during a disconnect and refreshes the same subscription on return', async () => {
    const { fake, list, current, ready } = setup(page([newer, { ...older, id: 'gone' }]))
    await ready()
    const previous = current()
    fake.losePaseo()
    await vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('stale') })
    const added = { ...newer, id: 'new', archivedAt: after }
    const last = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answerWatch('agents.watch', () => page([older], 'tail'))
    fake.answer('agents.list', () => last.promise)
    fake.restorePaseo()
    await vi.waitFor(() => { expect(fake.requests('agents.list').at(-1)?.args[0]?.page?.cursor).toBe('tail') })
    expect(current()).toBe(previous)
    last.resolve(page([added]))
    await ready()
    expect([...current().values()]).toEqual([older, added])
    expect(fake.watches('agents.watch')).toHaveLength(1)
  })

  it('accepts the restored snapshot before online and trusts a backward archive timestamp', async () => {
    const { fake, list, current, ready } = setup(page([newer]))
    await ready()
    const kernel = fake.watches('kernel.watch')[0]!
    kernel.update({ state: 'reconnecting', version: 'test' })
    await vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('stale') })
    const archived = { ...older, archivedAt: before }
    fake.watches('agents.watch')[0]!.snapshot(page([archived]))
    await ready()
    kernel.update({ state: 'online', version: 'test' })
    expect(current().get('a')).toEqual(archived)
  })

  it('reads from page one when online arrives without a restored snapshot', async () => {
    const { fake, list, current, ready } = setup(page([older]))
    await ready()
    const kernel = fake.watches('kernel.watch')[0]!
    kernel.update({ state: 'reconnecting', version: 'test' })
    await vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('stale') })
    fake.answer('agents.list', () => page([newer]))
    kernel.update({ state: 'online', version: 'test' })
    await ready()
    expect(current().get('a')).toEqual(newer)
  })

  it('keeps loading through a failed first page and starts over after the delay without going offline', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => { log.mockRestore() })
    const { fake, list, current } = setup(page([older], 'tail'))
    fake.answer('agents.list', (query) => {
      if (query?.page?.cursor) throw createBackendError({ message: 'private details', code: 'PAGE_TIMEOUT' })
      return page([newer])
    })
    await vi.advanceTimersByTimeAsync(499)
    expect(list.phase.getSnapshot()).toBe('loading')
    expect(current().size).toBe(0)
    expect(log.mock.calls).toEqual([['agents.list', 'PAGE_TIMEOUT']])
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.requests('agents.list').map(call => call.args[0]?.page?.cursor)).toEqual(['tail', undefined])
    expect(list.phase.getSnapshot()).toBe('ready')
    expect(current().get('a')).toEqual(newer)
  })

  it('reopens an ended subscription on a still-online host and stops scheduled retries on abort', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { fake, controller, list } = setup(page([older]))
    const lost = createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' })
    await vi.advanceTimersByTimeAsync(0)
    fake.watches('agents.watch')[0]!.fail(lost)
    await vi.advanceTimersByTimeAsync(499)
    expect(fake.watches('agents.watch')).toHaveLength(1)
    expect(list.phase.getSnapshot()).toBe('stale')
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.watches('agents.watch')).toHaveLength(2)
    expect(list.phase.getSnapshot()).toBe('ready')
    fake.watches('agents.watch')[1]!.fail(lost)
    await vi.advanceTimersByTimeAsync(1)
    controller.abort()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fake.watches('agents.watch')).toHaveLength(2)
  })

  it('remains loading on initial disconnect, backs off repeated kernel failures and cancels the wait', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { fake, controller, list } = setup(page([]))
    fake.loseBackend()
    fake.answerWatch('kernel.watch', () => ({ state: 'reconnecting' as const, version: 'test' }))
    await vi.advanceTimersByTimeAsync(500)
    expect(fake.watches('kernel.watch')).toHaveLength(2)
    fake.loseBackend()
    await vi.advanceTimersByTimeAsync(999)
    expect(fake.watches('kernel.watch')).toHaveLength(2)
    expect(list.phase.getSnapshot()).toBe('loading')
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.watches('kernel.watch')).toHaveLength(3)
    fake.loseBackend()
    controller.abort()
    await vi.advanceTimersByTimeAsync(5000)
    expect(fake.watches('kernel.watch')).toHaveLength(3)
  })

  it('accepts usage and metrics alone from older pushes, not from stale imports', async () => {
    const { fake, list, current, ready } = setup(page([newer]))
    await ready()
    const agent = { ...older, lastUsage: { inputTokens: 10 }, sessionMetrics: [{ id: 'cost', label: 'Cost', value: '1' }] }
    list.put(agent)
    expect(current().get('a')).toEqual(newer)
    fake.watches('agents.watch')[0]!.update({ type: 'agent_update', payload: { kind: 'upsert', agent } })
    await vi.waitFor(() => {
      expect(current().get('a')).toEqual({ ...newer, lastUsage: agent.lastUsage, sessionMetrics: agent.sessionMetrics })
    })
  })

  it('fills missing conversations from all history pages and confirms removals before dropping them', async () => {
    const { fake, current, ready } = setup(page([older]))
    const saved = { ...newer, provider: 'claude-retired', id: 'saved' }
    fake.answer('agents.history', query => query?.page?.cursor ? page([saved]) : page([newer], 'more'))
    await ready()
    expect([...current().values()]).toEqual([older, saved])
    const watch = fake.watches('agents.watch')[0]!
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: 'a' } })
    await vi.waitFor(() => { expect(current().get('a')).toEqual(newer) })
    fake.answer('agents.history', () => page([]))
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: 'saved' } })
    await vi.waitFor(() => { expect(current().has('saved')).toBe(false) })
    expect(current().get('a')).toEqual(newer)
  })

  it('does not resurrect a new conversation removed during the first retry delay', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { list, fake, current } = setup(page([], 'tail'))
    fake.answer('agents.list', (query) => {
      if (query?.page?.cursor) throw createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' })
      return page([])
    })
    await vi.advanceTimersByTimeAsync(1)
    const watch = fake.watches('agents.watch')[0]!
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: newer } })
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: newer.id } })
    await vi.advanceTimersByTimeAsync(1)
    expect(list.phase.getSnapshot()).toBe('loading')
    expect(current().size).toBe(0)
    await vi.advanceTimersByTimeAsync(500)
    expect(list.phase.getSnapshot()).toBe('ready')
    expect(current().size).toBe(0)
  })

  it('keeps other conversations live while history checks a removal and respects a later upsert', async () => {
    const { fake, ready, current } = setup(page([older]))
    await ready()
    const history = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answer('agents.history', () => history.promise)
    const watch = fake.watches('agents.watch')[0]!
    watch.update({ type: 'agent_update', payload: { kind: 'remove', agentId: older.id } })
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: { ...older, id: 'other' } } })
    await vi.waitFor(() => { expect(current().has('other')).toBe(true) })
    expect(current().get(older.id)).toEqual(older)
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: newer } })
    await vi.waitFor(() => { expect(current().get(newer.id)).toEqual(newer) })
    history.resolve(page([]))
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(current().get(newer.id)).toEqual(newer)
    expect(current().has('other')).toBe(true)
  })

  it('keeps backing off when each new subscription dies just after its first successful read', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { fake, list } = setup(page([older]))
    await vi.advanceTimersByTimeAsync(0)
    const fail = () => {
      fake.watches('agents.watch').at(-1)!.fail(createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' }))
    }
    for (const wait of [500, 1000, 2000, 4000]) {
      const count = fake.watches('agents.watch').length
      expect(list.phase.getSnapshot()).toBe('ready')
      fail()
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(fake.watches('agents.watch')).toHaveLength(count)
      await vi.advanceTimersByTimeAsync(1)
      expect(fake.watches('agents.watch')).toHaveLength(count + 1)
    }
    await vi.advanceTimersByTimeAsync(5000)
    fail()
    await vi.advanceTimersByTimeAsync(500)
    expect(list.phase.getSnapshot()).toBe('ready')
  })

  it('never installs a superseded page read', async () => {
    const { fake, current, ready, controller } = setup(page([older], 'next'))
    const last = Promise.withResolvers<SnapshotOf<'agents.watch'>>()
    fake.answer('agents.list', () => last.promise)
    await vi.waitFor(() => { expect(fake.requests('agents.list')).toHaveLength(1) })
    const watch = fake.watches('agents.watch')[0]!
    watch.snapshot(page([newer]))
    await ready()
    last.resolve(page([{ ...older, id: 'gone' }]))
    watch.update({ type: 'agent_update', payload: { kind: 'upsert', agent: { ...older, id: 'live' } } })
    await vi.waitFor(() => { expect(current().has('live')).toBe(true) })
    expect(current().has('gone')).toBe(false)
    controller.abort()
    expect(watch.isOpen).toBe(false)
    expect(fake.watches('kernel.watch')[0]?.isOpen).toBe(false)
  })

  it('waits for online after a terminal subscription failure and reopens after losing the backend', async () => {
    const { fake, current, list, ready } = setup(page([older]))
    await ready()
    const stream = fake.watches('agents.watch')[0]!
    stream.fail(createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'Disconnected' }))
    await vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('stale') })
    expect(fake.watches('agents.watch')).toHaveLength(1)
    fake.answerWatch('agents.watch', () => page([newer]))
    fake.restorePaseo()
    await ready()
    expect(current().get('a')).toEqual(newer)
    fake.goOffline({ state: 'offline', reason: 'failed', logTail: [] })
    await vi.waitFor(() => { expect(list.phase.getSnapshot()).toBe('stale') })
    expect(fake.watches('agents.watch')).toHaveLength(2)
    fake.restorePaseo()
    await ready()
    fake.loseBackend()
    await vi.waitFor(() => { expect(fake.watches('kernel.watch')).toHaveLength(2) }, { timeout: 5000 })
    await ready()
    expect(fake.watches('agents.watch')).toHaveLength(4)
    expect(fake.watches('agents.watch').filter(watch => watch.isOpen)).toHaveLength(1)
  })
})

describe('session entries', () => {
  const hostId = createFakeBackend().hostId
  const serverId = 'server'
  const context = {
    hostId, serverId, providers: { custom: { extends: 'claude' } }, agents: new Map<string, AgentSnapshotPayload>(),
  }

  it('projects the current provider, mode, prompt time, effective effort and context usage', () => {
    const agent = agentSnapshot({
      id: 'chat', provider: 'custom', title: null, cwd: '/project', model: 'm', updatedAt: after, lastUserMessageAt: before,
      currentModeId: 'plan', metadata: { 'oa.chosenMode': 'auto' }, thinkingOptionId: 'low', effectiveThinkingOptionId: 'high',
      lastUsage: { contextWindowMaxTokens: 100, contextWindowUsedTokens: 0 }, requiresAttention: true, attentionReason: 'finished',
    })
    expect(entryOf(agent, context)).toEqual({
      ref: { hostId, id: 'chat' }, agentId: 'claude-code', supplierId: 'custom', title: '', cwd: '/project', modelId: 'm',
      updatedAt: Date.parse(after), lastPromptAt: Date.parse(before), modeId: 'auto', strengthId: 'high', context: { used: 0, size: 100 },
      archived: false, unread: true, reachable: true, status: 'idle', recovery: 'ready',
      actions: ['follow', 'earlier', 'search', 'follow-task', 'fork', 'configure', 'move', 'send', 'cancel', 'respond',
        'reconcile', 'queue', 'rewind-conversation', 'rewind-files', 'add-directory', 'stop-task', 'archive-task', 'rename',
        'archive', 'mark-read'],
    })
    expect(entryOf({ ...agent, metadata: {} }, context).modeId).toBe('default')
    const switched = entryOf({ ...agent, provider: 'codex', currentModeId: 'auto-review' }, context)
    expect(switched).toMatchObject({ agentId: 'codex', supplierId: 'codex', modeId: 'auto-review' })
    expect(switched.actions).not.toContain('rewind-files')
  })

  it('only links parents of this server, and stops grouping an archived child when its parent is restored', () => {
    const child = { ...older, archivedAt: after, labels: { 'paseo.parent-agent-id': 'parent', 'paseo.parent-server-id': serverId } }
    const agents = new Map([['parent', agentSnapshot({ id: 'parent', archivedAt: before })]])
    const family = { ...context, agents }
    const archived = entryOf(child, family)
    expect(archived).toMatchObject({ parent: { hostId, id: 'parent' }, archived: true, archivedAt: Date.parse(after), isArchivedAlong: true })
    expect(archived.actions).toEqual(['follow', 'earlier', 'search', 'follow-task', 'fork', 'rename', 'unarchive'])
    expect(entryOf(child, { ...family, serverId: 'another' })).not.toHaveProperty('parent')
    agents.set('parent', agentSnapshot({ id: 'parent' }))
    expect(entryOf(child, family)).not.toHaveProperty('isArchivedAlong')
  })

  it('does not clear a permission as unread or describe a busy conversation as waiting for background work', () => {
    const agent = agentSnapshot({ status: 'initializing', waitingOn: 1 })
    expect(entryOf(agent, context).status).toBe('running')
    const waiting = entryOf({
      ...agent, requiresAttention: true, attentionReason: 'permission',
      pendingPermissions: [{ id: 'ask', kind: 'tool', name: 'Shell', provider: 'claude' }],
    }, context)
    expect(waiting).toMatchObject({ status: 'needs-input', unread: false })
    expect(waiting).not.toHaveProperty('isAwaiting')
    expect(waiting.actions).not.toContain('mark-read')
    expect(waiting.actions).toContain('steer')
    expect(entryOf({ ...agent, status: 'idle' }, context).isAwaiting).toBe(true)
    expect(entryOf({ ...older, backgroundWork: { count: 1 } }, context).isAwaiting).toBe(true)
  })

  it('uses the current provider configuration after a removal and re-add, not a stale snapshot flag', () => {
    const agent = { ...older, provider: 'custom', providerUnavailable: true }
    expect(entryOf(agent, { ...context, providers: {} }).reachable).toBe(false)
    const restored = entryOf(agent, context)
    expect(restored.reachable).toBe(true)
    expect(restored.actions).toContain('send')
    expect(entryOf({ ...agent, provider: 'claude' }, context).reachable).toBe(true)
    expect(entryOf({ ...agent, provider: 'codex' }, context).reachable).toBe(true)
  })

  it('keeps history readable for closed or unavailable conversations without guessing a continuation', () => {
    const closed = agentSnapshot({ status: 'closed' })
    const history = entryOf(closed, context)
    expect(history).toMatchObject({ recovery: 'history-only', lastPromptAt: Date.parse(closed.createdAt) })
    expect(history).not.toHaveProperty('modelId')
    expect(history.actions).not.toContain('send')
    expect(history.actions).toContain('stop-task')
    const saved = entryOf({ ...closed, persistence: { provider: 'claude', sessionId: 'saved' } }, context)
    expect(saved.recovery).toBe('requires-resume')
    expect(saved.actions).toContain('send')
    const offline = entryOf({ ...older, provider: 'claude-removed' }, context)
    expect(offline.reachable).toBe(false)
    expect(offline.actions).toEqual(['follow', 'earlier', 'search', 'follow-task', 'fork', 'rename', 'archive'])
    const removed = entryOf({ ...older, provider: 'claude-removed' }, context)
    expect(removed.agentId).toBe('claude-code')
    expect(entryOf({ ...older, provider: 'codex-removed' }, context).agentId).toBe('codex')
    expect(removed.actions).not.toContain('move')
    expect(removed.actions).not.toContain('send')
  })
})
