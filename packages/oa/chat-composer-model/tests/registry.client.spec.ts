// @vitest-environment jsdom
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createComposerRegistry } from '../src/index.ts'

beforeEach(() => { localStorage.clear() })

/** The directory's own words, short. */
const problemOf = ({ availability }: AgentEntry) => availability === 'ready' ? undefined : 'cannot start'

const modeWords = ({ id, standing }: AgentEntry['modes'][number]) => ({ label: standing?.level ?? id, detail: standing?.practice ?? 'not known' })

function store<T>(initial: T) {
  const listeners = new Set<() => void>()
  let value = initial
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

function setup() {
  const block = store<{ reason: string } | undefined>(undefined)
  const set = vi.fn((id: string, next: { reason: string } | undefined) => {
    expect(id).toBe('s')
    block.set(next)
  })
  const commandsRunning = store<ReadonlySet<string>>(new Set())
  const agents = store<readonly unknown[]>([])
  const known = store<readonly unknown[]>([])
  const choices = store(new Map<string, unknown>())
  const choose = vi.fn((id: string, choice: unknown) => {
    const next = new Map(choices.getSnapshot())
    if (choice === undefined) next.delete(id)
    else next.set(id, choice)
    choices.set(next)
  })
  const statuses = store<ReadonlyMap<string, unknown>>(new Map())
  const input = store({ draft: 'message', phase: 'plain', attachmentIds: [] })
  const session = Object.assign(store({ blank: true, running: false, awaitingFirstTurn: false, openState: 'open' }), {
  })
  const binding = { sessionId: 's', session, ctx: { effect: vi.fn() } }
  const ctx = {
    agentSessions: { agents, known,
      busyEnter: store('steer'), modEnter: store(false), enterKeys: () => ({ plain: 'steer', accelerated: 'queue' }),
      sessions: store(new Map()), choices, choose, states: store(new Map()),
      offers: store(new Map()), moves: store(new Map()), planMove: () => {},
      look: () => {},
      lookAgain: () => {},
      limits: async () => undefined,
      problemOf, modeWords, switchWords: () => undefined, refresh: async () => {} },
    conversation: {
      input: { for: () => ({ state: input }) },
      blocks: { storeFor: () => block, set },
    },
    sessions: { binding: () => binding }, sessionSources: { commandsRunning },
    uiSession: { sessionStatus: statuses }, workspaces: { list: store({ items: [] }) },
    hosts: { local: 'h', list: store([{ id: 'h', name: 'Test host' }]) },
    hostStatus: { of: () => ({ status: store({ state: 'connected' }) }) },
  }
  const registry = createComposerRegistry(ctx as never)
  const left = registry.open(binding as never, 'left')
  return {
    registry, left, agents, known, choose, block, commandsRunning, statuses, input, session, offers: ctx.agentSessions.offers,
  }
}

const strengths = [{ id: 'high', label: 'High', description: '' }, { id: 'low', label: 'Low', description: '' }]
const agent = (id: string, more: object = {}) => ({
  hostId: 'h', id, label: id, order: 0, availability: 'ready', modes: [], defaults: {}, capabilities: ['create'],
  inputs: { prompt: {}, mcp: {}, plugins: [] },
  suppliers: [{ id: 'own', label: 'Own', official: true, status: 'ready', models: [{ id: 'big', label: 'Big', description: '', strengths }] }],
  ...more,
})

it('binds a fresh draft to the first agent that can run', () => {
  const { agents, choose, left, registry } = setup()
  agents.set([agent('away', { availability: 'not-installed' }), agent('one')])
  expect(choose).toHaveBeenCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big', strengthId: 'high' })
  expect(left.getSnapshot().readiness).toBe('ready')
  registry.dispose()
})

const connection = (id: string, more: object = {}) => ({
  id, label: id, official: id === 'own', status: 'ready', models: [{ id: 'big', label: 'Big', description: '', strengths }], ...more,
})

it('restores the last CLI, connection, model, effort and permission in a new registry', async () => {
  const models = ['big', 'small'].map(id => ({ id, label: id, description: '', strengths }))
  const modes = ['ask', 'full'].map(id => ({ id, label: id, description: '', unattended: id === 'full' }))
  const catalog = [agent('first'), agent('second', {
    modes, suppliers: [connection('own'), connection('work', { models })],
    defaults: { supplierId: 'own', isSupplierSet: true },
  })]
  const first = setup()
  first.agents.set(catalog)
  first.left.toggle('cli')
  first.left.pick('cli', 'second')
  first.left.pick('supplier', 'work')
  first.left.pick('model', 'small')
  await Promise.resolve()
  first.left.pick('strength', 'low')
  await Promise.resolve()
  first.left.selectMode('full', true)
  await Promise.resolve()
  first.registry.dispose()

  const next = setup()
  next.agents.set(catalog)
  expect(next.choose).toHaveBeenCalledExactlyOnceWith('s', {
    agentId: 'second', supplierId: 'work', modelId: 'small', strengthId: 'low', modeId: 'full',
  })
  next.registry.dispose()
})

const plan = { id: 'plan_mode', type: 'boolean', category: 'planning', name: 'Plan', description: '', currentValue: false }
const fast = { ...plan, id: 'fast_mode', category: 'speed', name: 'Fast' }
const offer = new Map([['s', { options: [plan, fast] }]])
const permissions = ['default', 'acceptEdits', 'auto', 'bypassPermissions']
const modes = permissions.map(id => ({ id, label: id, description: '', unattended: id === 'bypassPermissions' }))

it.each(permissions)('leaves planning when choosing Claude permission %s, including after restart', async (modeId) => {
  const claude = agent('claude-code', { modes })
  const first = setup()
  first.agents.set([claude])
  first.offers.set(offer)
  first.left.setSwitch('fast_mode', true)
  await Promise.resolve()
  first.left.setSwitch('plan_mode', true)
  await Promise.resolve()
  expect(first.left.getSnapshot().modes.some(mode => mode.isSelected)).toBe(false)
  first.left.selectMode(modeId, true)
  await Promise.resolve()
  const config = [{ configId: 'fast_mode', value: true }, { configId: 'plan_mode', value: false }]
  expect(first.left.getSnapshot().current).toMatchObject({ modeId, config })
  expect(first.left.getSnapshot().modes.find(mode => mode.isSelected)?.id).toBe(modeId)
  first.registry.dispose()

  const next = setup()
  next.agents.set([claude])
  next.offers.set(offer)
  expect(next.left.getSnapshot().current).toMatchObject({ modeId, config })
  next.registry.dispose()
})

it('keeps the independent Codex planning switch when changing permissions', async () => {
  const { left, agents, offers, registry } = setup()
  agents.set([agent('codex', { modes })])
  offers.set(offer)
  left.setSwitch('plan_mode', true)
  await Promise.resolve()
  left.selectMode('auto')
  expect(left.getSnapshot().current).toMatchObject({ modeId: 'auto', config: [{ configId: 'plan_mode', value: true }] })
  registry.dispose()
})

it('starts a draft on the connection the deployment chose, and passes over an agent whose only one cannot be used', () => {
  const started = (more: object) => {
    const { agents, choose, registry } = setup()
    agents.set([agent('one', more), agent('two')])
    registry.dispose()
    return choose.mock.calls.map(([, choice]) => choice)
  }
  const suppliers = [connection('own'), connection('work')]
  expect(started({ suppliers, defaults: { supplierId: 'work', isSupplierSet: true } })).toEqual([{ agentId: 'one', supplierId: 'work', modelId: 'big', strengthId: 'high' }])
  expect(started({ suppliers: [connection('own', { problem: 'misconfigured' })] })).toEqual([{ agentId: 'two', supplierId: 'own', modelId: 'big', strengthId: 'high' }])
})

it('waits for the first agent while it is looked for', () => {
  const { agents, choose, registry } = setup()
  agents.set([agent('one', { availability: 'loading', suppliers: [] }), agent('two')])
  expect(choose).not.toHaveBeenCalled()
  agents.set([agent('one'), agent('two')])
  expect(choose.mock.calls).toEqual([['s', { agentId: 'one', supplierId: 'own', modelId: 'big', strengthId: 'high' }]])
  registry.dispose()
})

it('starts a draft on the first agent that is offered and on nobody while there is none', () => {
  const { agents, known, choose, left, block, registry } = setup()
  const one = agent('one')
  const isOff = [agent('two', { unlisted: true }), one]
  known.set(isOff)
  agents.set(isOff)
  expect(choose).toHaveBeenLastCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big', strengthId: 'high' })
  expect(left.getSnapshot().clis.map(({ id }) => id)).toEqual(['one'])
  expect(block.getSnapshot()).toBeUndefined()
  // The one it was to start with is removed as well: the Host does not take the message in its place.
  known.set(isOff.map(entry => ({ ...entry, removed: true })))
  agents.set([])
  expect(choose).toHaveBeenLastCalledWith('s', undefined)
  expect(left.getSnapshot()).toMatchObject({ clis: [], current: null, readiness: 'loading' })
  expect(block.getSnapshot()).toMatchObject({ acceptsText: true })
  known.set([one])
  agents.set([one])
  expect(block.getSnapshot()).toBeUndefined()
  registry.dispose()
})

it('keeps the agent chosen for a draft while the directory is only being told of', () => {
  const { registry, known, agents, choose } = setup()
  choose('s', { agentId: 'two' })
  choose.mockClear()
  known.set([agent('one'), agent('two')])
  agents.set(known.getSnapshot())
  expect(choose).not.toHaveBeenCalled()
  known.set([agent('one'), agent('two', { removed: true })])
  expect(choose).toHaveBeenCalledWith('s', undefined)
  registry.dispose()
})

it('offers the agents of the directory in a draft and leaves the draft to the one that is picked', async () => {
  const { left, agents, choose, registry } = setup()
  agents.set([agent('one'), agent('two'), agent('three', { availability: 'not-connected' })])
  expect(left.getSnapshot().clis.map(row => [row.id, row.isDisabled])).toEqual([['one', false], ['two', false], ['three', true]])
  expect(left.getSnapshot().current).toMatchObject({ cliId: 'one', modelId: 'big' })
  left.toggle('cli')
  left.pick('cli', 'two')
  left.pick('model', 'big')
  expect(choose).toHaveBeenLastCalledWith('s', { agentId: 'two', supplierId: 'own', modelId: 'big', strengthId: 'high' })
  expect(left.getSnapshot().chosen?.cli.id).toBe('two')
  await vi.waitFor(() => { expect(left.getSnapshot().isSaving).toBe(false) })
  registry.dispose()
})

it('blocks sending, not typing, while the directory changes, and does not begin while a command is not answered', () => {
  const { registry, left, block, commandsRunning } = setup()
  const session = 's' as never
  onTestFinished(left.subscribe(() => {}))
  commandsRunning.set(new Set(['s']))
  expect(left.getSnapshot().location.canChange).toBe(false)
  expect(registry.lockForDirectory(session, 'one moment')).toBeUndefined()
  commandsRunning.set(new Set(['another']))
  expect(left.getSnapshot().location.canChange).toBe(true)
  const unlock = registry.lockForDirectory(session, 'one moment')
  expect(block.getSnapshot()).toEqual({ reason: 'one moment', acceptsText: true })
  expect(left.getSnapshot()).toMatchObject({ isChangingDirectory: true, canConfigure: false })
  unlock?.()
  expect(block.getSnapshot()).toBeUndefined()
  expect(left.getSnapshot()).toMatchObject({ isChangingDirectory: false, canConfigure: true })
  registry.dispose()
})

it('goes on showing the agent that was picked, unchangeable, while the first message is on its way', () => {
  const { left, agents, choose, registry, input, session } = setup()
  onTestFinished(left.subscribe(() => {}))
  agents.set([agent('one')])
  choose('s', { agentId: 'one', supplierId: 'own', modelId: 'big', strengthId: 'high' })
  const current = { cliId: 'one', modelId: 'big' }
  const draft = input.getSnapshot()
  input.set({ ...draft, phase: 'sending' })
  // The conversation shows the message already, so it is blank no more.
  session.set({ ...session.getSnapshot(), blank: false, awaitingFirstTurn: true })
  expect(left.getSnapshot()).toMatchObject({ current, isStarting: true, canConfigure: false, canSetSwitches: false })
  // It did not start: the draft is back, and the choice can be changed.
  session.set({ ...session.getSnapshot(), blank: true, awaitingFirstTurn: false })
  input.set(draft)
  expect(left.getSnapshot()).toMatchObject({ phase: 'draft', current, isStarting: false, canConfigure: true })
  // A later message locks nothing.
  session.set({ ...session.getSnapshot(), blank: false, awaitingFirstTurn: false })
  input.set({ ...draft, phase: 'sending' })
  expect(left.getSnapshot().isStarting).toBe(false)
  registry.dispose()
})

it('tells what holds a conversation while it is at rest, and forgets it once that is over', () => {
  const { registry, agents, known, block, statuses } = setup()
  const tell = (...listed: unknown[]) => {
    known.set(listed)
    agents.set(listed.filter(entry => !(entry as { removed?: true }).removed))
  }
  expect(registry.holds.getSnapshot().size).toBe(0)
  tell(agent('two', { removed: true }), agent('one', { removed: true }))
  expect(registry.holds.getSnapshot().get('s' as never)).toMatchObject({ kind: 'no-cli', steps: [{ step: 'add' }, { step: 'add' }] })
  // Nothing goes to the Host in the place of a CLI that is not there.
  expect(block.getSnapshot()).toMatchObject({ acceptsText: true })
  tell(agent('two', { removed: true }), agent('one', { availability: 'loading', suppliers: [] }))
  expect(registry.holds.getSnapshot().get('s' as never)).toMatchObject({ kind: 'no-cli' })
  tell(agent('two', { removed: true }), agent('one'))
  expect(registry.holds.getSnapshot().size).toBe(0)
  expect(block.getSnapshot()).toBeUndefined()
  statuses.set(new Map([['s', { running: true }]]))
  tell(agent('two', { removed: true }), agent('one', { removed: true }))
  expect(registry.holds.getSnapshot().size).toBe(0)
  registry.dispose()
})
