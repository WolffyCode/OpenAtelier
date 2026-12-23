// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { Recall, resolveCli, type Cli } from '../src/catalog.ts'
import { ComposerSession, type Facts, type Source } from '../src/session.ts'
import { Surface } from '../src/surface.ts'
import { contextOf } from '../src/projections.ts'
import { activeChoice, embeddedCli } from '../src/dsh-catalog.ts'
import type { Choice } from '../src/index.ts'

const low = { id: 'low', label: 'Low' }
const high = { id: 'high', label: 'High' }
const models = [
  { id: 'a', label: 'First', strengths: [low, high], defaultStrengthId: 'high' },
  { id: 'b', label: 'Second', strengths: [low], defaultStrengthId: 'low' },
  ...Array.from({ length: 6 }, (_, i) => ({ id: String(i), label: 'Test ' + String(i) })),
]
const initial = { cliId: 'local', supplierId: 'one', modelId: 'a', strengthId: 'high' }
const local = resolveCli({
  id: 'local', label: 'Local', availability: 'ready', login: 'authenticated',
  capabilities: ['configure'], models: [],
  modes: [{ id: 'full', label: 'Full', dangerous: true, requiresConfirmation: true, isSelected: false }],
  suppliers: [
    { id: 'one', official: true, label: 'One', status: 'ready', models },
    { id: 'two', official: false, label: 'Two', status: 'warning', problem: 'warn', models, defaultModelId: 'b' },
  ],
})
const other = resolveCli({
  id: 'other', label: 'Other', availability: 'ready', login: 'unknown', models, modes: [], capabilities: [],
})
const offline: Cli = { ...other, id: 'offline', availability: 'unavailable' }

function setup() {
  const facts: Facts = {
    current: initial, phase: 'idle', loading: false, saving: false, busy: false, blocked: false, isCommandRunning: false, isStarting: false, canSwitch: true, error: null,
    clis: [local, offline, other], draft: 'test', attachments: false,
    meter: { pressure: undefined, breakdown: undefined, stats: undefined, usage: undefined },
    places: { sessionId: 'test' as never, hostId: 'host', hosts: [{ id: 'host', name: 'Device', isLocal: true, online: true }], workspaces: [] },
  }
  let publish = () => {}
  const configure = vi.fn(async (choice: Choice) => {
    facts.current = choice
    publish()
  })
  const setDraft = vi.fn()
  const recheck = vi.fn()
  const source: Source = {
    read: () => facts,
    subscribe(listener) { publish = listener; return () => { publish = () => {} } },
    refresh: vi.fn(async () => {}), recheck, setDraft, configure,
  }
  const recall = new Recall()
  const session = new ComposerSession(source, recall)
  const view = new Surface(session, 'first')
  return { view, session, source, recheck, facts, configure, setDraft, recall, update: () => { publish() } }
}

it('browses without changing the toolbar and uses the provider default before the first pick', async () => {
  const { view, configure, session } = setup()
  const sibling = new Surface(session, 'second')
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
  expect(sibling.getSnapshot().chosen?.supplier).toMatchObject({ kind: 'warning', problem: 'warn' })
  expect(configure).toHaveBeenCalledWith({ ...initial, supplierId: 'two', strengthId: 'low' })
  await Promise.resolve()
  view.pick('model', '0')
  expect(view.getSnapshot().picker).toBeNull()
  expect(view.getSnapshot().current).not.toHaveProperty('strengthId')
  view.open('model')
  expect(view.pickerKey({ key: 'ArrowRight' })).toBe(true)
  expect(view.getSnapshot().picker?.column).toBe('model')
})

it('keeps an active official connection visible only in the conversation that uses it', () => {
  const { view, configure } = setup()
  view.open('model')
  expect(view.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['one', 'two'])
  expect(view.getSnapshot().picker?.showsOfficial).toBe(false)
  const otherChat = setup()
  otherChat.facts.phase = 'draft'
  otherChat.view.open('model')
  expect(otherChat.view.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['one', 'two'])
  otherChat.view.pick('cli', 'other')
  expect(otherChat.view.getSnapshot().picker?.rows.supplier).toMatchObject([{ official: true, isSelected: true }])
  expect(otherChat.view.getSnapshot().picker?.rows.model.map(item => item.id)).toContain('a')
  otherChat.view.showOfficial(true)
  expect(otherChat.view.getSnapshot().picker?.rows.supplier).toHaveLength(1)
  const sibling = new Surface(otherChat.session, 'second')
  sibling.open('model')
  expect(sibling.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['one', 'two'])
  sibling.showOfficial(false)
  expect(sibling.getSnapshot().picker?.rows.supplier.map(row => row.id)).toEqual(['one', 'two'])
  expect(view.getSnapshot().current).toEqual(initial)
  expect(configure).not.toHaveBeenCalled()
  expect(otherChat.configure).not.toHaveBeenCalled()
})

it('changes only effort on a draft using the official account while the preference is off', () => {
  const { facts, view, configure } = setup()
  facts.phase = 'draft'
  view.open('strength')
  expect(view.getSnapshot().picker?.path).toEqual(initial)
  view.pick('strength', 'low')
  expect(configure).toHaveBeenCalledExactlyOnceWith({ ...initial, strengthId: 'low' })
})

it('offers a usable official account when all other connections are unavailable', () => {
  const { facts, view } = setup()
  facts.phase = 'draft'
  facts.current = { ...initial, cliId: 'other', supplierId: 'other' }
  facts.clis = [other, { ...local, suppliers: local.suppliers.map(item => item.official ? item : { ...item, status: 'unavailable' }) }]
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

it('skips disabled runtimes and lets the user cancel a staged switch', () => {
  const { view, configure } = setup()
  view.toggle('cli')
  view.showOfficial(true)
  view.pick('cli', 'offline')
  expect(view.getSnapshot().picker?.column).toBe('cli')
  view.pickerKey({ key: 'ArrowDown' })
  expect(view.getSnapshot().picker?.path.cliId).toBe('other')
  expect(view.getSnapshot().picker?.applies).toBe('switchWithoutContext')
  view.pick('model', 'a')
  expect(view.getSnapshot().staged?.cliId).toBe('other')
  expect(view.getSnapshot().current).toEqual(initial)
  view.cancelSwitch()
  expect(view.getSnapshot().staged).toBeNull()
  view.toggle('cli')
  view.pick('cli', 'other')
  view.pick('model', 'b')
  view.showOfficial(false)
  expect(view.getSnapshot().staged?.modelId).toBe('b')
  expect(configure).not.toHaveBeenCalled()
})

it('locks a started session without configure and requires acknowledgement for dangerous modes', () => {
  const { view, facts, configure, update } = setup()
  facts.clis = [{ ...local, capabilities: [] }]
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
  view.pick('cli', 'other', true)
  view.pick('model', 'a', false)
  expect(configure).toHaveBeenCalledWith(expect.objectContaining({ cliId: 'other', modelId: 'a', modeId: 'full' }))
})

const cautious = { id: 'ask', label: 'Ask', level: 'ask-always', isSelected: false, dangerous: false, requiresConfirmation: false } as const
const full = { ...local.modes[0]!, level: 'never-ask' } as const

it.each(['draft', 'idle'] as const)('keeps the current mode across suppliers in a %s conversation', async (phase) => {
  const { view, facts, configure, recall, update } = setup()
  facts.phase = phase
  facts.clis = [{ ...local, modes: [cautious, full], defaultModeId: 'full' }]
  facts.current = { ...initial, modeId: 'full' }
  recall.remember('host', { ...initial, supplierId: 'two', modeId: 'full' })
  update()
  view.selectMode('ask')
  await Promise.resolve()
  view.toggle('supplier')
  view.pick('supplier', 'two', true)
  view.pick('model', 'a', false)
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ supplierId: 'two', modeId: 'ask' }))
})

it('carries a user choice by level across CLIs even when the same mode id means more access', async () => {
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
  view.pick('cli', 'other', true)
  view.pick('model', 'a', false)
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({ cliId: 'other', modeId: 'readonly' }))
})

it('falls back only to a stricter level and blocks a switch with no safe choice', () => {
  const { view, facts, update } = setup()
  facts.current = { ...initial, modeId: 'edit' }
  const edits = { ...cautious, id: 'edit', level: 'ask-beyond-workspace' } as const
  facts.clis = [{ ...local, modes: [edits, full] }, { ...other, modes: [full], defaultModeId: 'full' }]
  update()
  view.toggle('cli')
  view.pick('cli', 'other', true)
  expect(view.getSnapshot().picker?.path.cliId).toBe('local')
  facts.clis = [facts.clis[0]!, { ...other, modes: [full, cautious], defaultModeId: 'full' }]
  update()
  view.pick('cli', 'other', true)
  view.pick('model', 'a', false)
  expect(view.getSnapshot().staged?.modeId).toBe('ask')
})

it('lets a conversation leave a connection that stopped working for another of its CLI', () => {
  const { view, facts, configure, update } = setup()
  const [one, two] = local.suppliers
  facts.clis = [{ ...local, suppliers: [{ ...one!, status: 'unavailable', problem: 'signed out' }, two!] }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', canConfigure: true, chosen: { supplier: { kind: 'warning', problem: 'signed out' } } })
  view.toggle('supplier')
  view.pick('supplier', 'two')
  view.pick('model', 'b')
  expect(configure).toHaveBeenLastCalledWith({ cliId: 'local', supplierId: 'two', modelId: 'b', strengthId: 'low' })
})

it('shows what a started conversation runs with when nothing of its CLI works, and says so in a blank one', () => {
  const { view, facts, update } = setup()
  const [one] = local.suppliers
  facts.clis = [{ ...local, availability: 'unavailable', suppliers: [{ ...one!, status: 'unavailable', problem: 'signed out' }] }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', chosen: { supplier: { kind: 'warning', problem: 'signed out' } } })
  facts.phase = 'draft'
  update()
  expect(view.getSnapshot().readiness).toBe('none')
})

it('tells a blank conversation on a connection that stopped working that Enter sends nothing', () => {
  const { view, facts, update } = setup()
  facts.phase = 'draft'
  update()
  expect(view.getSnapshot().hint.parts).not.toEqual([{ key: null, action: 'cliMissing' }])
  const [one, two] = local.suppliers
  facts.clis = [{ ...local, suppliers: [{ ...one!, status: 'unavailable' }, two!] }]
  update()
  expect(view.getSnapshot()).toMatchObject({ readiness: 'ready', hint: { parts: [{ key: null, action: 'cliMissing' }] } })
})

it('projects only advertised efforts and labels and preserves failures independently', () => {
  const routes = {
    groups: [{ id: 'p', name: 'Test provider', models: [
      { id: 'm', name: 'Test', reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } },
    ] }],
    failures: [{ id: 'failed', name: 'Unavailable', message: 'failed to load' }],
  }
  const cli = embeddedCli({ id: 'dsh', label: 'Own' }, routes)
  expect(cli).toMatchObject({ id: 'dsh', label: 'Own', availability: 'ready' })
  expect(cli.suppliers[1]).toMatchObject({ status: 'unavailable', problem: 'failed to load' })
  expect(activeChoice(cli, { provider: 'p', model: 'm' })).toMatchObject({ supplierId: 'p', modelId: 'm', strengthId: 'low' })
  expect(embeddedCli({ id: 'dsh', label: 'Own' }, { groups: [], failures: [] }).availability).toBe('unavailable')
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
  expect(recall.restore('second', local)).toEqual(initial)
  // Before the first pick, a connection that may not work gives way to one that does, unless there is no other.
  const [one, two] = local.suppliers
  const doubtful = { ...one!, status: 'warning' as const }
  expect(recall.restore('second', { ...local, suppliers: [doubtful, { ...two!, status: 'ready' }] })).toMatchObject({ supplierId: 'two' })
  expect(recall.restore('second', { ...local, suppliers: [doubtful] })).toMatchObject({ supplierId: 'one' })
  expect(recall.restore('host', { ...local, suppliers: local.suppliers.slice(0, 1) })).toEqual(initial)
})

it('starts every new conversation on the connection set as the default, with its defaults and whatever is wrong with it', () => {
  const { recall } = setup()
  const [one, two] = local.suppliers
  const models = two!.models.map(model => ({ ...model, defaultStrengthId: 'low' }))
  const set = (status: 'ready' | 'warning' | 'unavailable') => ({ ...local, defaultSupplierId: 'two', suppliers: [one!, { ...two!, models, status }] })
  recall.remember('host', { ...initial, supplierId: 'two', modelId: models.at(-1)!.id, strengthId: 'gone' })
  recall.remember('host', { ...initial, supplierId: 'one' })
  for (const status of ['ready', 'warning', 'unavailable'] as const) {
    expect(recall.restore('host', set(status))).toMatchObject({ supplierId: 'two', modelId: two!.defaultModelId ?? models[0]!.id, strengthId: 'low' })
  }
  // One the user names is taken as it was used last.
  expect(recall.restore('host', set('ready'), 'one')).toMatchObject({ supplierId: 'one' })
})

it('lets the default connection be chosen while it does not work, and no other one', () => {
  const { session, facts, configure } = setup()
  const broken = { ...local, suppliers: local.suppliers.map(entry => entry.id === 'two' ? { ...entry, status: 'unavailable' as const } : entry) }
  const choice = { cliId: broken.id, supplierId: 'two', modelId: 'b', strengthId: 'low' }
  facts.phase = 'draft'
  facts.clis = [broken]
  session.commit(choice)
  expect(configure).not.toHaveBeenCalled()
  facts.clis = [{ ...broken, defaultSupplierId: 'two' }]
  session.commit(choice)
  expect(configure).toHaveBeenCalledWith(choice)
})

it('looks again at a troubled connection as the picker opens, and offers a refresh while its CLI has one', () => {
  const { view, recheck, facts, configure, update } = setup()
  view.toggle('supplier')
  view.open('cli')
  expect(recheck).toHaveBeenCalledTimes(1)
  expect(view.getSnapshot().canRefresh).toBe(true)
  // It may work by now, so it can be chosen and started on.
  facts.phase = 'draft'
  view.pick('supplier', 'two')
  view.pick('model', 'b')
  view.pick('strength', 'low')
  expect(configure).toHaveBeenCalledWith(expect.objectContaining({ supplierId: 'two', modelId: 'b' }))
  facts.clis = [resolveCli({ ...local, suppliers: local.suppliers.map(({ problem: _problem, ...entry }) => ({ ...entry, status: 'ready' as const })) })]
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
