// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { Recall, resolveCli, targetMode, type Cli } from '../src/catalog.ts'
import { ComposerSession, type Facts, type Source } from '../src/session.ts'
import { Surface } from '../src/surface.ts'
import { contextOf } from '../src/projections.ts'
import type { Choice } from '../src/index.ts'

const low = { id: 'low', label: 'Low' }
const high = { id: 'high', label: 'High' }
const astra = {
  id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra',
  strengths: [low, { id: 'medium', label: 'Medium' }], defaultStrengthId: 'medium',
}
const models = [
  { id: 'a', label: 'First', strengths: [low, high], defaultStrengthId: 'high' },
  { id: 'b', label: 'Second', strengths: [low], defaultStrengthId: 'low' },
  ...Array.from({ length: 6 }, (_, i) => ({ id: String(i), label: 'Test ' + String(i) })),
]
const initial = { cliId: 'local', supplierId: 'one', modelId: 'a', strengthId: 'high' }
const local = resolveCli({
  id: 'local', label: 'Local', availability: 'ready',
  capabilities: ['configure'], models: [],
  modes: [{ id: 'full', label: 'Full', dangerous: true, requiresConfirmation: true, isSelected: false }],
  suppliers: [
    { id: 'one', official: true, label: 'One', models },
    { id: 'two', official: false, label: 'Two', models, defaultModelId: 'b' },
  ],
})
const other = resolveCli({
  id: 'other', label: 'Other', availability: 'ready', models, modes: [], capabilities: [],
})
const offline: Cli = { ...other, id: 'offline', availability: 'unavailable' }

beforeEach(() => { localStorage.clear() })

function setup() {
  const facts: Facts = {
    current: initial, phase: 'idle', loading: false, saving: false, busy: false, blocked: false, isCommandRunning: false, isStarting: false, canSwitch: true, error: null,
    clis: [local, offline, other], draft: 'test', attachments: false, enterKeys: { plain: 'steer', accelerated: 'queue' },
    meter: { pressure: undefined, breakdown: undefined, stats: undefined, usage: undefined },
    places: { sessionId: 'test' as never, hostId: 'host', hosts: [{ id: 'host', name: 'Device', isLocal: true, online: true }], workspaces: [] },
  }
  let publish = () => {}
  const configure = vi.fn(async (choice: Choice) => {
    facts.current = choice
    publish()
  })
  const setDraft = vi.fn()
  const source: Source = {
    read: () => facts,
    subscribe(listener) { publish = listener; return () => { publish = () => {} } },
    findHold: () => undefined, refresh: vi.fn(async () => {}), setDraft, setSwitch: vi.fn(), configure,
  }
  const recall = new Recall()
  const session = new ComposerSession(source, recall)
  const openSettings = vi.fn()
  const view = new Surface(session, 'first', openSettings)
  return { view, openSettings, session, source, facts, configure, setDraft, recall, update: () => { publish() } }
}

it('starts GPT-6.3 Astra at medium even when the previous model used low', () => {
  const { view, facts, configure, update } = setup()
  facts.phase = 'draft'
  facts.current = { ...initial, strengthId: 'low' }
  facts.clis = [{ ...local, suppliers: [{ ...local.suppliers[0]!, models: [...models, astra] }] }]
  update()
  view.open('model')
  view.pick('model', astra.id)
  expect(configure).toHaveBeenCalledExactlyOnceWith({ ...initial, modelId: astra.id, strengthId: 'medium' })
})

it('browses without changing the toolbar and uses the provider default before the first pick', async () => {
  const { view, configure, session } = setup()
  const sibling = new Surface(session, 'second', vi.fn())
  view.toggle('supplier')
  view.pick('supplier', 'two')
  const snapshot = view.getSnapshot()
  expect(snapshot.chosen?.supplier.kind).toBe('official')
  expect(snapshot.picker?.path).toMatchObject({ modelId: 'b', strengthId: 'low' })
  expect(snapshot.picker?.rows.supplier.find(row => row.isSelected)?.label).toBe('Two')
  expect(configure).not.toHaveBeenCalled()
  view.pick('model', 'a')
  expect(view.getSnapshot().picker?.column).toBe('strength')
  expect(sibling.getSnapshot().picker).toBeNull()
  expect(sibling.getSnapshot().chosen?.supplier).toMatchObject({ kind: 'custom' })
  expect(configure).toHaveBeenCalledWith({ ...initial, supplierId: 'two', strengthId: 'high', modeId: 'full' })
  await Promise.resolve()
  view.pick('model', '0')
  expect(view.getSnapshot().picker).toBeNull()
  expect(view.getSnapshot().current).not.toHaveProperty('strengthId')
  view.open('model')
  expect(view.pickerKey({ key: 'ArrowRight' })).toBe(true)
  expect(view.getSnapshot().picker?.column).toBe('model')
})

it('offers a connection that is turned off only in the conversation that is on it', () => {
  const { view, facts, update } = setup()
  const [one, two] = local.suppliers
  facts.clis = [{ ...local, suppliers: [{ ...one!, isUnlisted: true as const }, two!] }, other]
  update()
  view.open('supplier')
  expect(view.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['one', 'two'])
  facts.current = { ...initial, supplierId: 'two' }
  update()
  expect(view.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['two'])
})

it('marks the default connection and one something is wrong with, and tells how much a model holds', () => {
  const { view, facts, update, openSettings } = setup()
  const [one, two] = local.suppliers
  facts.clis = [{ ...local, defaultSupplierId: 'two', suppliers: [{ ...one!, models: [{ ...models[0]!, contextWindow: 272_000 }] }, { ...two!, trouble: 'key-missing' }] }]
  update()
  view.open('model')
  const { rows } = view.getSnapshot().picker!
  expect(rows.supplier.map(({ isDefault, trouble }) => [isDefault, trouble])).toEqual([[undefined, undefined], [true, 'key-missing']])
  expect(rows.model[0]?.contextWindow).toBe(272_000)
  view.manage()
  expect(openSettings).toHaveBeenCalledWith('local')
  expect(view.getSnapshot().picker).toBeNull()
})

it('changes only effort on a draft that is on the own account', () => {
  const { facts, view, configure } = setup()
  facts.phase = 'draft'
  view.open('strength')
  expect(view.getSnapshot().picker?.path).toEqual(initial)
  view.pick('strength', 'low')
  expect(configure).toHaveBeenCalledExactlyOnceWith({ ...initial, strengthId: 'low' })
})

it('offers the official account when it is the only connection', () => {
  const { facts, view } = setup()
  facts.phase = 'draft'
  facts.current = { ...initial, cliId: 'other', supplierId: 'other' }
  facts.clis = [other, { ...local, suppliers: local.suppliers.filter(item => item.official) }]
  view.open('cli')
  view.pick('cli', 'local')
  expect(view.getSnapshot().picker?.path).toMatchObject({ cliId: 'local', supplierId: 'one' })
  expect(view.getSnapshot().picker?.rows.supplier[0]).toMatchObject({ official: true, isSelected: true })
})

it('closes after choosing a strength with the pointer or keyboard', () => {
  const { view, configure } = setup()
  view.open('model')
  view.pick('strength', 'low')
  expect(view.getSnapshot().picker).toBeNull()
  expect(configure).toHaveBeenCalledWith({ ...initial, strengthId: 'low' })
  const second = setup().view
  second.open('strength')
  second.pickerKey({ key: 'Enter' })
  expect(second.getSnapshot().picker).toBeNull()
})

it('keeps all models in the keyboard list and ignores composition', () => {
  const { view, configure } = setup()
  view.toggle('model')
  expect(view.getSnapshot().picker?.rows.model).toHaveLength(8)
  expect(view.pickerKey({ key: 'Enter', composing: true })).toBe(false)
  view.pickerKey({ key: 'ArrowDown' })
  expect(view.getSnapshot().picker?.path.modelId).toBe('b')
  expect(configure).not.toHaveBeenCalled()
  view.pickerKey({ key: 'Enter' })
  expect(configure).toHaveBeenCalledWith({ ...initial, modelId: 'b', strengthId: 'low' })
  view.pickerKey({ key: 'Escape' })
  expect(view.getSnapshot().picker).toBeNull()
})

it('skips disabled runtimes', () => {
  const { view, configure } = setup()
  view.toggle('cli')
  view.pick('cli', 'offline')
  expect(view.getSnapshot().picker?.column).toBe('cli')
  view.pickerKey({ key: 'ArrowDown' })
  expect(view.getSnapshot().picker?.path.cliId).toBe('other')
  expect(configure).not.toHaveBeenCalled()
})

it('locks a started session without configure and requires acknowledgement for dangerous modes', () => {
  const { view, facts, configure, update } = setup()
  facts.clis = [{ ...local, capabilities: [] }]
  facts.canSwitch = false
  update()
  view.toggle('model')
  expect(view.getSnapshot().picker).toBeNull()
  view.selectMode('full', true)
  expect(configure).not.toHaveBeenCalled()
  facts.phase = 'draft'
  update()
  view.selectMode('full')
  expect(configure).not.toHaveBeenCalled()
  view.selectMode('full', true)
  expect(configure).toHaveBeenCalledWith({ ...initial, modeId: 'full' })
})

it('goes to another CLI whose new conversations start in a mode that asks for nothing', () => {
  const { view, facts, configure, update } = setup()
  facts.phase = 'draft'
  facts.clis = [local, { ...other, modes: local.modes, defaultModeId: 'full' }]
  update()
  view.toggle('cli')
  view.pick('cli', 'other')
  view.pick('model', 'a')
  expect(configure).toHaveBeenCalledWith(expect.objectContaining({ cliId: 'other', modelId: 'a', modeId: 'full' }))
})

const cautious = { id: 'ask', label: 'Ask', level: 'ask-always', isSelected: false, dangerous: false, requiresConfirmation: false } as const
const full = { ...local.modes[0]!, level: 'never-ask' } as const

it.each(['draft', 'idle'] as const)('uses the target connection’s remembered mode in a %s conversation', async (phase) => {
  const { view, facts, configure, recall, update } = setup()
  facts.phase = phase
  facts.clis = [{ ...local, modes: [cautious, full], defaultModeId: 'full' }]
  facts.current = { ...initial, modeId: 'full' }
  recall.remember('host', { ...initial, supplierId: 'two', modeId: 'full' })
  update()
  view.selectMode('ask')
  await Promise.resolve()
  view.toggle('supplier')
  view.pick('supplier', 'two')
  view.pick('model', 'a')
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ supplierId: 'two', modeId: 'full' }))
})

it('uses the target default even when the source has a different permission level', async () => {
  const { view, facts, configure, update } = setup()
  facts.phase = 'draft'
  facts.current = { ...initial, modeId: 'full' }
  facts.clis = [
    { ...local, modes: [cautious, full], defaultModeId: 'full' },
    { ...other, modes: [{ ...full, id: 'ask' }, { ...cautious, id: 'readonly' }], defaultModeId: 'ask' },
  ]
  update()
  view.selectMode('ask')
  await Promise.resolve()
  view.toggle('cli')
  view.pick('cli', 'other')
  view.pick('model', 'a')
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ cliId: 'other', modeId: 'ask' }))
})

it('uses the target default across CLIs and ignores missing preferences', () => {
  const target = { ...other, modes: [full, cautious], defaultModeId: 'ask' }
  expect(targetMode(target, 'missing')).toBe('ask')
  expect(targetMode(target, 'full')).toBe('full')
  expect(targetMode({ ...target, defaultModeId: 'gone' })).toBe('full')
  expect(targetMode({ ...target, modes: [] })).toBeUndefined()
})

it('lets a conversation leave a connection that is gone for another of its CLI', () => {
  const { view, facts, configure, update } = setup()
  facts.clis = [{ ...local, suppliers: local.suppliers.slice(1) }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', canConfigure: true, chosen: { supplier: { kind: 'missing' } } })
  view.toggle('supplier')
  view.pick('supplier', 'two')
  view.pick('model', 'b')
  expect(configure).toHaveBeenLastCalledWith({ cliId: 'local', supplierId: 'two', modelId: 'b', strengthId: 'low', modeId: 'full' })
})

it('shows what a started conversation runs with when nothing of its CLI works, and says so in a blank one', () => {
  const { view, facts, update } = setup()
  facts.clis = [{ ...local, availability: 'unavailable' }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', chosen: { cli: { isDisabled: true }, supplier: { kind: 'official' } } })
  facts.phase = 'draft'
  update()
  expect(view.getSnapshot().readiness).toBe('none')
})

it('tells a blank conversation on a connection without a model that Enter sends nothing', () => {
  const { view, facts, update } = setup()
  facts.phase = 'draft'
  update()
  expect(view.getSnapshot().hint.parts).not.toEqual([{ key: null, action: 'cliMissing' }])
  const [one, two] = local.suppliers
  facts.clis = [{ ...local, suppliers: [{ ...one!, models: [] }, two!] }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', hint: { parts: [{ key: null, action: 'cliMissing' }] } })
})

it('derives occupancy and cumulative totals without charging reasoning twice or inventing cost', () => {
  const meter = {
    pressure: { projectedTokens: 70, pressureTokens: 51, contextWindow: 100 }, breakdown: undefined,
    stats: { steps: 4, turns: 2, llmMs: 300, toolMs: 150, ttftMs: 0, ttftSteps: 0, decodeMs: 200, decodeTokens: 20 },
    usage: { uncachedInputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 40, outputTokens: 5 },
  }
  const result = contextOf(meter)
  expect(result?.level).toBe('filling')
  expect(result?.session).toEqual({ tokens: 105, turns: 2, tokensPerSecond: 100, steps: 4, cacheHitPercent: 50 })
  meter.pressure.projectedTokens = 90
  expect(contextOf(meter)?.level).toBe('full')
  expect(contextOf({ ...meter, cost: { amount: 1.5, currency: 'USD' } })?.session.cost).toEqual({ amount: 1.5, currency: 'USD' })
  meter.pressure.contextWindow = 0
  expect(contextOf(meter)).toBeNull()
})

it('groups host projects, requests workspace changes and inserts editable starters only into empty drafts', () => {
  const { view, facts, update, setDraft } = setup()
  facts.phase = 'draft'
  facts.draft = ''
  facts.places.workspaces = ['one', 'two', 'default-workspace'].map(name => ({
    workspaceId: name as never, title: name, path: '/home/user/' + name,
    sessionIds: name === 'one' ? [facts.places.sessionId] : [], createdAt: '', updatedAt: '',
  }))
  const onRequest = vi.fn()
  view.onLocationRequest(onRequest)
  expect(view.getSnapshot().location.groups[0]?.projects).toHaveLength(2)
  expect(view.getSnapshot().location.project?.name).toBe('one')
  view.selectProject(null)
  view.selectProject('two')
  view.chooseOtherDirectory()
  expect(onRequest.mock.calls).toEqual([
    [{ kind: 'project', id: 'default-workspace' }], [{ kind: 'project', id: 'two' }], [{ kind: 'other' }],
  ])
  expect(view.getSnapshot().quickStarts.map(item => item.id)).toEqual(['structure', 'fix', 'tests', 'changes'])
  view.applyQuickStart('changes', '整理改动：')
  expect(setDraft).toHaveBeenCalledWith('整理改动：', 'first')
  facts.draft = 'text'
  update()
  expect(view.getSnapshot().quickStarts).toHaveLength(0)
  facts.phase = 'running'
  update()
  view.selectProject('two')
  expect(onRequest).toHaveBeenCalledTimes(3)
})

it('recalls the latest valid provider per host and drops removed choices', () => {
  const { recall } = setup()
  recall.remember('host', { ...initial, supplierId: 'two', modelId: 'gone', strengthId: 'gone' })
  expect(recall.restore('host', local)).toMatchObject({ supplierId: 'two', modelId: 'b', strengthId: 'low' })
  expect(recall.restore('second', local)).toEqual({ ...initial, modeId: local.modes[0]!.id })
  expect(recall.restore('host', { ...local, suppliers: local.suppliers.slice(0, 1) })).toEqual({ ...initial, modeId: local.modes[0]!.id })
})

it('restores effort per model and connection without saving failed changes', async () => {
  const { view, configure, recall, facts, update } = setup()
  facts.clis = [{ ...local, suppliers: [{ ...local.suppliers[0]!, models: [...models, astra] }] }]
  update()
  view.open('strength')
  view.pick('strength', 'low')
  await Promise.resolve()
  view.open('model')
  view.pick('model', astra.id)
  await Promise.resolve()
  expect(view.getSnapshot().current?.strengthId).toBe('medium')
  view.pick('model', 'a')
  expect(view.getSnapshot().current).toEqual({ ...initial, strengthId: 'low' })
  await Promise.resolve()
  configure.mockRejectedValueOnce(new Error('refused'))
  view.pick('strength', 'high')
  await Promise.resolve()
  expect(view.getSnapshot().error?.message).toBe('refused')
  expect(new Recall().restore('host', local)?.strengthId).toBe('low')
  const other = { ...local, suppliers: [{ ...local.suppliers[1]!, defaultModelId: 'a' }] }
  expect(recall.restore('host', other)?.strengthId).toBe('high')
})

it('uses the configured default only when the remembered connection is unavailable', () => {
  const { recall } = setup()
  const cli = { ...local, defaultSupplierId: 'two' }
  expect(recall.restore('host', cli)).toMatchObject({ supplierId: 'two', modelId: 'b' })
  recall.remember('host', initial, 'model')
  expect(new Recall().restore('host', cli)).toMatchObject(initial)
  expect(recall.restore('host', cli, 'two')).toMatchObject({ supplierId: 'two', modelId: 'b' })
  recall.remember('host', { ...initial, supplierId: 'gone' }, 'model')
  expect(recall.restore('host', cli)?.supplierId).toBe('two')
})

it('offers a refresh only while a CLI cannot be used', () => {
  const { view, facts, update } = setup()
  expect(view.getSnapshot().canRefresh).toBe(true)
  facts.clis = [local]
  update()
  expect(view.getSnapshot().canRefresh).toBe(false)
})

it('has nothing set while the directory changes, and changes no directory while something is set or sent', async () => {
  const { session, view, configure, source, facts, update } = setup()
  facts.phase = 'draft'
  update()
  const saving = Promise.withResolvers<undefined>()
  configure.mockReturnValueOnce(saving.promise)
  session.commit({ ...initial, modelId: 'b', strengthId: 'low' })
  expect(view.getSnapshot().location.canChange).toBe(false)
  expect(session.lockForDirectory()).toBeUndefined()
  saving.resolve(undefined)
  await vi.waitFor(() => { expect(view.getSnapshot().location.canChange).toBe(true) })
  for (const underWay of ['busy', 'isCommandRunning'] as const) {
    facts[underWay] = true
    update()
    expect(view.getSnapshot().location.canChange).toBe(false)
    expect(session.lockForDirectory()).toBeUndefined()
    facts[underWay] = false
  }
  const setSwitch = vi.fn(() => Promise.resolve())
  source.setSwitch = setSwitch
  view.toggle('model')
  const unlock = session.lockForDirectory()
  expect(view.getSnapshot()).toMatchObject({ isChangingDirectory: true, canConfigure: false, picker: null, location: { canChange: false } })
  expect(session.lockForDirectory()).toBeUndefined()
  configure.mockClear()
  view.toggle('model')
  view.selectMode('full', true)
  session.commit(initial)
  await session.setSwitch('fast', true)
  expect(configure).not.toHaveBeenCalled()
  expect(setSwitch).not.toHaveBeenCalled()
  unlock?.()
  expect(view.getSnapshot()).toMatchObject({ isChangingDirectory: false, canConfigure: true, location: { canChange: true } })
})

it('leaves everything as it was chosen while the first message is on its way', async () => {
  const { view, session, source, facts, configure, update } = setup()
  const setSwitch = vi.fn(() => Promise.resolve())
  source.setSwitch = setSwitch
  Object.assign(facts, { phase: 'awaiting', isStarting: true })
  update()
  expect(view.getSnapshot()).toMatchObject({ canConfigure: false, canSetSwitches: false, current: initial })
  view.toggle('model')
  view.selectMode('full', true)
  await session.setSwitch('fast', true)
  expect(view.getSnapshot().picker).toBeNull()
  expect(configure).not.toHaveBeenCalled()
  expect(setSwitch).not.toHaveBeenCalled()
})

it('recalls a draft mode after restart, isolates providers and falls back when a mode disappears', async () => {
  const { view, facts, update } = setup()
  const cli = { ...local, modes: [cautious, full], defaultModeId: 'ask' }
  facts.clis = [cli]
  facts.phase = 'draft'
  facts.current = { ...initial, modeId: 'ask' }
  update()
  view.selectMode('full', true)
  await Promise.resolve()
  const next = new Recall()
  expect(next.restore('host', cli)?.modeId).toBe('full')
  expect(next.restore('host', cli, 'two')?.modeId).toBe('ask')
  expect(next.restore('host', { ...cli, id: 'other' })?.modeId).toBe('ask')
  expect(next.restore('host', { ...cli, modes: [cautious] })?.modeId).toBe('ask')
  facts.phase = 'idle'
  update()
  view.selectMode('ask')
  await Promise.resolve()
  expect(new Recall().restore('host', { ...cli, defaultModeId: 'full' })?.modeId).toBe('ask')
})

it('keeps modes and offered switches scoped to the selected connection', () => {
  const recall = new Recall()
  const cli = { ...local, modes: [cautious, full], defaultModeId: 'ask', defaultSupplierId: 'one' }
  const option = { id: 'plan / fast', type: 'boolean', name: 'Plan', description: '', currentValue: false } as const
  recall.remember('host', { ...initial, modeId: 'full' })
  recall.remember('host', { ...initial, modeId: 'full', modelId: 'b' }, { configId: option.id, value: true })
  recall.remember('host', { ...initial, supplierId: 'two', modeId: 'ask' })
  expect(recall.restore('host', cli)).toMatchObject({ supplierId: 'two', modeId: 'ask', modelId: 'a' })
  expect(new Recall().switches('host', 'local', 'one', [option])).toEqual([{ configId: option.id, value: true }])
  expect(recall.switches('host', 'local', 'two', [option])).toEqual([])
  expect(recall.switches('host', 'local', 'one', [])).toEqual([])
})

it('takes the profile mode and controls, clearing a remembered mode for a profile without one', async () => {
  const { session, facts, update } = setup()
  const cli = { ...local, modes: [cautious, full], defaultModeId: 'ask' }
  facts.phase = 'draft'
  facts.clis = [cli]
  facts.current = { ...initial, modeId: 'ask' }
  update()
  const profile = { id: 'example', revision: '1' }
  const config = [{ configId: 'fast', value: true }]
  session.commit({ ...initial, modeId: 'full', profile, config }, true)
  await Promise.resolve()
  const saved = new Recall()
  expect(saved.restore('host', cli)?.modeId).toBe('full')
  expect(saved.switches('host', 'local', 'one', [
    { id: 'fast', name: 'Fast', description: '', type: 'boolean', currentValue: false },
  ])).toEqual(config)
  session.commit({ ...initial, modeId: 'full', profile }, true, true)
  await Promise.resolve()
  expect(new Recall().restore('host', cli)?.modeId).toBe('ask')
})

it('sets the live Claude permission before leaving planning and only remembers both on success', async () => {
  const { view, source, facts, configure, update, recall } = setup()
  const cli = { ...local, id: 'claude-code', modes: [cautious, full] }
  facts.clis = [cli]
  const choice = { ...initial, cliId: cli.id, modeId: 'ask' }
  facts.current = choice
  const planning = { id: 'plan_mode', type: 'boolean', name: 'Plan', description: '', currentValue: true } as const
  facts.switches = [{ ...planning, kind: 'own', category: 'planning' }]
  recall.remember('host', choice, { configId: planning.id, value: true })
  const change = vi.fn(async () => {})
  source.setSwitch = change
  change.mockRejectedValueOnce(new Error('cannot leave plan'))
  update()
  view.selectMode('full', true)
  await vi.waitFor(() => { expect(view.getSnapshot().isSaving).toBe(false) })
  expect(configure).toHaveBeenCalledBefore(change)
  expect(change).toHaveBeenCalledWith('plan_mode', false)
  expect(view.getSnapshot().error).toEqual({ kind: 'mode', message: 'cannot leave plan' })
  expect(new Recall().restore('host', cli)?.modeId).toBe('ask')
  expect(new Recall().savedSwitches('host', choice)).toEqual([{ configId: 'plan_mode', value: true }])
  view.selectMode('full', true)
  await vi.waitFor(() => { expect(view.getSnapshot().isSaving).toBe(false) })
  expect(change).toHaveBeenCalledTimes(2)
  expect(new Recall().restore('host', cli)?.modeId).toBe('full')
  expect(new Recall().savedSwitches('host', choice)).toEqual([{ configId: 'plan_mode', value: false }])
})

it('remembers a successful planning switch but not a failed change or a definition', async () => {
  const { session, source, facts } = setup()
  const planning = { id: 'plan / work', type: 'boolean', name: 'Plan', description: '', currentValue: false } as const
  facts.switches = [{ ...planning, kind: 'own', category: 'planning' }]
  const set = vi.fn(async () => {})
  source.setSwitch = set
  await session.setSwitch(planning.id, true)
  set.mockRejectedValueOnce(new Error('unavailable'))
  await session.setSwitch(planning.id, false)
  await session.setSwitch('oa:persona', 'private')
  expect(new Recall().switches('host', 'local', 'one', [planning])).toEqual([{ configId: planning.id, value: true }])
  expect(localStorage.getItem('oa.composer.preferences')).not.toContain('private')
})

it('ignores obsolete local permission and planning records', () => {
  const key = JSON.stringify(['host', local.id, 'one'])
  const saved = { modeId: 'full', switches: [{ configId: 'plan_mode', value: true }] }
  localStorage.setItem('oa.composer.permissions', JSON.stringify([[key, saved]]))
  const recall = new Recall()
  expect(recall.restore('host', { ...local, modes: [cautious, full] })?.modeId).toBe('ask')
  expect(recall.savedSwitches('host', initial)).toEqual([])
})

it('ignores malformed stored options but accepts spaces and slashes in identifiers', () => {
  const cli = { ...local, id: 'my / CLI', modes: [cautious, full], defaultModeId: 'ask' }
  const key = JSON.stringify(['host', cli.id, 'one'])
  localStorage.setItem('oa.composer.preferences', JSON.stringify([[key, { modelId: 'b', modeId: 'full', switches: [{ configId: 'bad', value: 4 }] }]]))
  expect(new Recall().restore('host', cli)?.modeId).toBe('ask')
  new Recall().remember('host', { ...initial, cliId: cli.id, modeId: 'full' })
  expect(new Recall().restore('host', cli)?.modeId).toBe('full')
})

it.each(['ask', 'full'] as const)('restores the official %s mode after a round trip without changing either permission', async (modeId) => {
  const { recall, facts, session, configure } = setup()
  const cli = { ...local, modes: [cautious, full], defaultModeId: 'ask' }
  const target = { ...initial, supplierId: 'two', modeId: modeId === 'ask' ? 'full' : 'ask' }
  facts.clis = [cli, other]
  facts.current = { ...initial, modeId }
  recall.remember('host', facts.current)
  recall.remember('host', target)
  session.commit({ ...target, modeId })
  await Promise.resolve()
  expect(configure).toHaveBeenLastCalledWith(target)
  expect(new Recall().restore('host', cli, 'two')?.modeId).toBe(target.modeId)
  session.commit({ ...initial, modeId: target.modeId })
  await Promise.resolve()
  expect(configure).toHaveBeenLastCalledWith({ ...initial, modeId })
  session.commit({ ...initial, modelId: 'b', strengthId: 'low', modeId: target.modeId })
  await Promise.resolve()
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: 'b', modeId }))
  const restored = new Recall()
  expect(restored.restore('host', cli)).toMatchObject({ modeId, modelId: 'b' })
  expect(restored.restore('host', cli, 'two')?.modeId).toBe(target.modeId)
})

it('never grants a fresh connection the full access of the conversation it takes over', async () => {
  const { facts, session, configure } = setup()
  const cli = { ...local, modes: [cautious, full], defaultModeId: 'ask' }
  facts.clis = [cli]
  facts.current = { ...initial, modeId: 'full' }
  session.commit({ ...initial, supplierId: 'two', modeId: 'full' })
  await Promise.resolve()
  expect(configure).toHaveBeenCalledWith(expect.objectContaining({ supplierId: 'two', modeId: 'ask' }))
  expect(new Recall().restore('host', cli, 'two')?.modeId).toBe('ask')
  expect(new Recall().restore('host', { ...cli, defaultModeId: 'full' })?.modeId).toBe('full')
})
