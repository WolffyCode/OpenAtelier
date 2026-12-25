// @vitest-environment jsdom
import type { AgentEntry } from '@openatelier/agent-contracts/public'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DshSessionSettings } from '../src/dsh-settings.ts'
import { createComposerRegistry } from '../src/index.ts'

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

function setup(blank = false) {
  const groups = [{ id: 'p', name: 'Primary', models: [{ id: 'm', name: 'Model' }, { id: 'n', name: 'Next' }] }]
  const initial = { groups, failures: [], current: { provider: 'p', model: 'm' }, status: 'ready', error: null }
  const directory = store(initial)
  const select = vi.fn(async (current: typeof initial.current) => {
    directory.set({ ...initial, current })
    return { ok: true }
  })
  const directoryFor = vi.fn(() => ({ store: directory, select }))
  const catalog = Promise.withResolvers<{ ok: true; value: typeof initial }>()
  const block = store<{ reason: string } | undefined>(undefined)
  const set = vi.fn((id: string, next: { reason: string } | undefined) => {
    expect(id).toBe('s')
    block.set(next)
  })
  const on = () => () => {}
  const commandsRunning = store<ReadonlySet<string>>(new Set())
  const agents = store<readonly unknown[]>([])
  const known = store<readonly unknown[]>([])
  /** What is found out of an agent for the directory. */
  const signIns = store<ReadonlyMap<string, unknown>>(new Map())
  const choices = store(new Map<string, unknown>())
  const choose = vi.fn((id: string, choice: unknown) => {
    const next = new Map(choices.getSnapshot())
    if (choice === undefined) next.delete(id)
    else next.set(id, choice)
    choices.set(next)
  })
  const statuses = store<ReadonlyMap<string, unknown>>(new Map())
  const input = store({ draft: 'message', phase: 'plain', attachmentIds: [] })
  const session = Object.assign(store({ blank, running: false, awaitingFirstTurn: false, openState: 'open' }), {
    projections: { faceOf: (name: string) => store(name === 'plan' ? { active: false, pending: false } : undefined) },
  })
  const binding = { sessionId: 's', session, ctx: { effect: vi.fn() } }
  const ctx = {
    agentSessions: { agents, known, signIns,
      seenFrom: (_id: string, entry: { id: string }) => signIns.getSnapshot().get(entry.id) ?? entry,
      sessions: store(new Map()), choices, choose, states: store(new Map()), answered: store(new Map()),
      offers: store(new Map()),
      look: () => {},
      lookAgain: () => {},
      onCommand: () => () => {}, limits: async () => undefined,
      problemOf, modeWords, switchWords: () => undefined, refresh: async () => {}, recheck: () => {} },
    permissionOptions: { subscribe: on, read: () => [] },
    modelDirectories: { directoryFor },
    conversation: {
      input: { for: () => ({ state: input }) },
      blocks: { storeFor: () => block, set },
    },
    sessions: { binding: () => binding }, sessionSources: { commandsRunning },
    uiSession: { sessionStatus: statuses }, workspaces: { list: store({ items: [] }) },
    hosts: { local: 'h', list: store([{ id: 'h', name: 'Test host' }]) },
    hostStatus: { of: () => ({ status: store({ state: 'connected' }) }) },
    remote: {
      $on: on, models: { catalog: () => catalog.promise },
      permissionPresets: { catalog: async () => ({ ok: true, value: { options: [] } }) },
    },
    on,
  }
  const registry = createComposerRegistry(ctx as never)
  const left = registry.open(binding as never, 'left')
  const right = registry.open(binding as never, 'right')
  return {
    registry, left, right, agents, known, signIns, choose, select, directory, directoryFor, catalog,
    block, set, initial, commandsRunning, statuses, input, session,
  }
}

it('reports an acknowledged plan command that never changed mode', async () => {
  const plan = vi.spyOn(DshSessionSettings.prototype, 'setPlanning').mockResolvedValue(false)
  const { left, registry } = setup(true)
  try {
    left.setSwitch('plan', true)
    await vi.waitFor(() => { expect(left.getSnapshot().error?.message).toContain('计划模式未切换') })
  } finally {
    registry.dispose()
    plan.mockRestore()
  }
})

it('shares the current selection and ignores obsolete detection replies', async () => {
  const { registry, left, right, select, directory, directoryFor, catalog, block, initial } = setup()
  expect(directoryFor).toHaveBeenCalledTimes(1)
  const refresh = left.refresh()
  left.toggle('model')
  left.pick('model', 'n')
  expect(block.getSnapshot()?.reason).toBeTruthy()
  expect(select).toHaveBeenCalledWith({ provider: 'p', model: 'n' })
  catalog.resolve({ ok: true, value: { ...initial, groups: [] } })
  await refresh
  expect(right.getSnapshot().chosen?.model?.label).toBe('Next')
  expect(right.getSnapshot().picker).toBeNull()
  await vi.waitFor(() => { expect(block.getSnapshot()).toBeUndefined() })
  left.dispose()
  expect(directory.listeners.size).toBe(1)
  right.dispose()
  registry.dispose()
  expect(directory.listeners.size).toBe(0)
})

it('releases the DSH block on a failed switch and reports the failure', async () => {
  const { left, right, select, registry, block } = setup()
  select.mockRejectedValueOnce(new Error('selection rejected'))
  left.toggle('model')
  left.pick('model', 'n')
  expect(right.getSnapshot().canEdit).toBe(false)
  expect(block.getSnapshot()).toBeDefined()
  await vi.waitFor(() => { expect(right.getSnapshot().error?.message).toBe('selection rejected') })
  expect(block.getSnapshot()).toBeUndefined()
  expect(right.getSnapshot().canEdit).toBe(true)
  registry.dispose()
})

it('clears the session block on disposal and cannot clear a successor after settlement', async () => {
  const { left, select, registry, block, set } = setup()
  const request = Promise.withResolvers<{ ok: boolean }>()
  select.mockReturnValueOnce(request.promise)
  left.toggle('model')
  left.pick('model', 'n')
  expect(block.getSnapshot()).toBeDefined()
  registry.dispose()
  expect(block.getSnapshot()).toBeUndefined()
  block.set({ reason: 'other' })
  request.resolve({ ok: true })
  await request.promise
  expect(block.getSnapshot()?.reason).toBe('other')
  expect(set).toHaveBeenCalledTimes(2)
})

it('does not remove a block that another feature put in place during selection', async () => {
  const { left, registry, block } = setup()
  left.toggle('model')
  left.pick('model', 'n')
  block.set({ reason: 'other' })
  await vi.waitFor(() => { expect(left.getSnapshot().isSaving).toBe(false) })
  expect(block.getSnapshot()?.reason).toBe('other')
  registry.dispose()
})

const strengths = [{ id: 'high', label: 'High', description: '' }]
const agent = (id: string, more: object = {}) => ({
  hostId: 'h', id, label: id, order: 0, availability: 'ready', login: 'unknown', modes: [], defaults: {}, capabilities: ['create'],
  inputs: { prompt: {}, mcp: {}, plugins: [] },
  suppliers: [{ id: 'own', label: 'Own', official: true, status: 'ready', models: [{ id: 'big', label: 'Big', description: '', strengths }] }],
  ...more,
})

it('binds a fresh draft to a usable sender when the embedded CLI cannot run', () => {
  const { agents, directory, choose, left, registry } = setup(true)
  directory.set({ ...directory.getSnapshot(), groups: [] })
  agents.set([agent('dsh', { embedded: true }), agent('away', { availability: 'not-installed' }), agent('one', { login: 'authenticated' })])
  expect(choose).toHaveBeenCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big' })
  expect(left.getSnapshot().readiness).toBe('ready')
  registry.dispose()
})

const connection = (id: string, more: object = {}) => ({
  id, label: id, official: id === 'own', status: 'ready', models: [{ id: 'big', label: 'Big', description: '', strengths }], ...more,
})

it('does not pass over what it cannot tell of: a draft starts on another account only where nobody is signed in for certain', () => {
  const started = (more: object) => {
    const { agents, directory, choose, registry } = setup(true)
    directory.set({ ...directory.getSnapshot(), groups: [] })
    agents.set([agent('dsh', { embedded: true }), agent('one', more), agent('two', { login: 'authenticated' })])
    registry.dispose()
    return choose.mock.calls.map(([, choice]) => choice)
  }
  const work = { supplierId: 'work', isSupplierSet: true }
  // The account could not be asked for; the command of the connection failed, or did not answer.
  expect(started({ login: 'unknown' })).toEqual([{ agentId: 'one', supplierId: 'own', modelId: 'big' }])
  for (const problem of ['command-failed', 'directory-mismatch', undefined]) {
    const suppliers = [connection('own'), connection('work', { problem })]
    expect(started({ login: 'authenticated', suppliers, defaults: work })).toEqual([{ agentId: 'one', supplierId: 'work', modelId: 'big' }])
    // Its own account does not matter to it.
    expect(started({ login: 'checking', suppliers, defaults: work })).toEqual([{ agentId: 'one', supplierId: 'work', modelId: 'big' }])
  }
  expect(started({ suppliers: [connection('own', { problem: 'signed-out' })] })).toEqual([{ agentId: 'two', supplierId: 'own', modelId: 'big' }])
})

it('waits for the first agent while it is looked for, or its account is', () => {
  const { agents, signIns, directory, choose, registry } = setup(true)
  directory.set({ ...directory.getSnapshot(), groups: [] })
  const others = [agent('two', { login: 'authenticated' })]
  agents.set([agent('one', { availability: 'loading', suppliers: [] }), ...others])
  agents.set([agent('one', { login: 'checking' }), ...others])
  // Nobody is signed in; whether the project has a key of its own is being looked up.
  const signedOut = agent('one', { login: 'signed-out', suppliers: [connection('own', { problem: 'signed-out' })] })
  signIns.set(new Map([['one', agent('one', { login: 'checking' })]]))
  agents.set([signedOut, ...others])
  expect(choose).not.toHaveBeenCalled()
  signIns.set(new Map([['one', agent('one', { login: 'signed-out' })]]))
  expect(choose.mock.calls).toEqual([['s', { agentId: 'one', supplierId: 'own', modelId: 'big' }]])
  registry.dispose()
})

it('starts a draft on the first agent that is offered once DeepSeek is off or removed, and offers neither', () => {
  const { agents, known, choose, left, block, registry } = setup(true)
  const one = agent('one', { login: 'authenticated' })
  const isOff = [agent('dsh', { embedded: true, unlisted: true }), agent('two', { unlisted: true, login: 'authenticated' }), one]
  known.set(isOff)
  agents.set(isOff)
  expect(choose).toHaveBeenLastCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big' })
  expect(left.getSnapshot().clis.map(({ id }) => id)).toEqual(['one'])
  expect(block.getSnapshot()).toBeUndefined()
  // The one it was to start with is removed as well: DSH does not take the message in its place.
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

it('goes on listing an agent that is off in the conversation it has', () => {
  const { left, agents, known, registry } = setup()
  const listed = [agent('dsh', { embedded: true, unlisted: true }), agent('one')]
  known.set(listed)
  agents.set(listed)
  expect(left.getSnapshot().clis.map(({ id }) => id)).toEqual(['dsh', 'one'])
  expect(left.getSnapshot().current).toMatchObject({ cliId: 'dsh' })
  registry.dispose()
})

it('keeps the agent chosen for a draft while the directory is only being told of', () => {
  const { registry, known, agents, choose } = setup(true)
  choose('s', { agentId: 'two' })
  choose.mockClear()
  known.set([agent('one'), agent('two', { login: 'authenticated' })])
  agents.set(known.getSnapshot())
  expect(choose).not.toHaveBeenCalled()
  known.set([agent('one'), agent('two', { removed: true })])
  expect(choose).toHaveBeenCalledWith('s', undefined)
  registry.dispose()
})

it('offers the agents of the directory in a draft and leaves the draft to the one that is picked', async () => {
  const { left, agents, choose, select, registry } = setup(true)
  agents.set([agent('dsh', { embedded: true, suppliers: [] }), agent('one'), agent('three', { availability: 'not-connected' })])
  expect(left.getSnapshot().clis.map(row => [row.id, row.isDisabled])).toEqual([['dsh', false], ['one', false], ['three', true]])
  expect(left.getSnapshot().current).toMatchObject({ cliId: 'dsh', modelId: 'm' })
  left.toggle('cli')
  left.pick('cli', 'one')
  left.pick('model', 'big')
  expect(choose).toHaveBeenLastCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big' })
  expect(select).not.toHaveBeenCalled()
  expect(left.getSnapshot().chosen?.cli.id).toBe('one')
  await vi.waitFor(() => { expect(left.getSnapshot().isSaving).toBe(false) })
  left.pick('cli', 'dsh')
  left.pick('model', 'n')
  await vi.waitFor(() => { expect(choose).toHaveBeenLastCalledWith('s', undefined) })
  registry.dispose()
})

it('lets an agent without a sign-in be picked, on its own account as well', () => {
  const { left, agents, choose, registry } = setup(true)
  const own = { id: 'own', label: 'Own', official: true, status: 'ready', models: [{ id: 'big', label: 'Big', description: '', strengths }] }
  agents.set([agent('one', { login: 'signed-out', suppliers: [own] })])
  expect(left.getSnapshot().clis.map(row => [row.id, row.isDisabled])).toEqual([['one', false]])
  left.toggle('cli')
  left.pick('cli', 'one')
  left.pick('model', 'big')
  expect(choose).toHaveBeenLastCalledWith('s', { agentId: 'one', supplierId: 'own', modelId: 'big' })
  registry.dispose()
})

it('keeps the other agents out of a conversation that already started', () => {
  const { left, agents, registry } = setup()
  agents.set([agent('dsh', { embedded: true }), agent('one')])
  expect(left.getSnapshot().clis.map(row => [row.id, row.isDisabled])).toEqual([['dsh', false], ['one', true]])
  registry.dispose()
})

it('blocks sending, not typing, while the directory changes, and does not begin while a command is not answered', () => {
  const { registry, left, block, commandsRunning } = setup(true)
  const session = 's' as never
  onTestFinished(left.subscribe(() => {}))
  commandsRunning.set(new Set(['s']))
  expect(left.getSnapshot().location.canChange).toBe(false)
  expect(registry.lockForDirectory(session, 'one moment')).toBeUndefined()
  expect(block.getSnapshot()).toBeUndefined()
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
  const { left, agents, choose, registry, input, session } = setup(true)
  onTestFinished(left.subscribe(() => {}))
  agents.set([agent('dsh', { embedded: true, suppliers: [] }), agent('one')])
  choose('s', { agentId: 'one', supplierId: 'own', modelId: 'big' })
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
  const { registry, agents, known, block, session, statuses } = setup(true)
  const keyless = { id: 'p', label: 'Own', official: false, status: 'ready', problem: 'key-missing', models: [] }
  const tell = (...listed: unknown[]) => {
    known.set(listed)
    agents.set(listed.filter(entry => !(entry as { removed?: true }).removed))
  }
  expect(registry.holds.getSnapshot().size).toBe(0)
  tell(agent('dsh', { embedded: true, removed: true }), agent('one', { removed: true }))
  expect(registry.holds.getSnapshot().get('s' as never)).toMatchObject({ kind: 'no-cli', steps: [{ step: 'add' }, { step: 'add' }] })
  // Nothing goes to DSH in the place of a CLI that is not there.
  expect(block.getSnapshot()).toMatchObject({ acceptsText: true })
  tell(agent('dsh', { embedded: true, removed: true }), agent('one', { availability: 'loading', suppliers: [] }))
  expect(registry.holds.getSnapshot().get('s' as never)).toMatchObject({ kind: 'no-cli' })
  tell(agent('dsh', { embedded: true, removed: true }), agent('one'))
  expect(registry.holds.getSnapshot().size).toBe(0)
  expect(block.getSnapshot()).toBeUndefined()
  // Started, it is DSH's: its own provider counts, once no turn runs.
  tell(agent('dsh', { embedded: true, suppliers: [keyless] }), agent('one'))
  statuses.set(new Map([['s', { running: true }]]))
  session.set({ ...session.getSnapshot(), blank: false })
  expect(registry.holds.getSnapshot().size).toBe(0)
  statuses.set(new Map())
  expect(registry.holds.getSnapshot().get('s' as never)).toMatchObject({ kind: 'key-missing', name: 'Own', supplierId: 'p' })
  registry.dispose()
})
