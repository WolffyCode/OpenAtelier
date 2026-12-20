import { expect, it, vi } from 'vitest'
import { Recall, resolveCli, type Cli } from '../src/catalog.ts'
import { ComposerSession, type Facts, type Source } from '../src/session.ts'
import { Surface } from '../src/surface.ts'
import { contextOf } from '../src/projections.ts'
import { activeChoice, clisOf } from '../src/dsh-catalog.ts'
import { DEFAULT_COMPOSER_CONFIG, type Choice } from '../src/index.ts'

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
    current: initial, phase: 'idle', loading: false, saving: false, busy: false, blocked: false, error: null,
    clis: [local, offline, other], draft: 'test', attachments: false,
    meter: { pressure: undefined, breakdown: undefined, stats: undefined, usage: undefined },
    places: { sessionId: 'test' as never, hostId: 'host', hosts: [{ id: 'host', name: 'Device', online: true }], workspaces: [] },
  }
  let publish = () => {}
  const configure = vi.fn(async (choice: Choice) => {
    facts.current = choice
    publish()
  })
  const switchAndSend = vi.fn<NonNullable<Source['switchAndSend']>>().mockResolvedValue(undefined)
  const submit = vi.fn()
  const setDraft = vi.fn()
  const source: Source = {
    read: () => facts,
    subscribe(listener) { publish = listener; return () => { publish = () => {} } },
    refresh: vi.fn(async () => {}), setDraft, submit, configure, switchAndSend,
  }
  const recall = new Recall()
  const session = new ComposerSession(source, recall)
  const view = new Surface(session, 'first')
  return { view, session, facts, configure, switchAndSend, submit, setDraft, recall, update: () => { publish() } }
}

it('browses without changing the toolbar and uses the provider default before the first pick', async () => {
  const { view, configure, session } = setup()
  const sibling = new Surface(session, 'second')
  view.toggle('supplier')
  view.pick('supplier', 'two', true)
  const snapshot = view.getSnapshot()
  expect(snapshot.chosen?.supplier.kind).toBe('official')
  expect(snapshot.picker?.path).toMatchObject({ modelId: 'b', strengthId: 'low' })
  expect(snapshot.picker?.rows.model.some(row => row.isInUse)).toBe(false)
  expect(snapshot.picker?.rows.supplier[0]?.isInUse).toBe(true)
  expect(snapshot.picker?.trail).toEqual(['Local', 'Two'])
  expect(configure).not.toHaveBeenCalled()
  view.pick('model', 'a', false)
  expect(view.getSnapshot().picker?.column).toBe('strength')
  expect(sibling.getSnapshot().picker).toBeNull()
  expect(sibling.getSnapshot().chosen?.supplier).toMatchObject({ kind: 'warning', problem: 'warn' })
  expect(configure).toHaveBeenCalledWith({ ...initial, supplierId: 'two', strengthId: 'low' })
  await Promise.resolve()
  view.pick('model', '0', true)
  expect(view.getSnapshot().picker?.column).toBe('model')
  expect(view.getSnapshot().current).not.toHaveProperty('strengthId')
  expect(view.pickerKey({ key: 'ArrowRight' }, false)).toBe(true)
  expect(view.getSnapshot().picker?.column).toBe('model')
})

it('filters eight names, protects search cursor and IME and keeps keyboard browsing local', () => {
  const { view, configure } = setup()
  view.toggle('model')
  expect(view.getSnapshot().picker?.hasSearch).toBe(true)
  view.search('  tESt 5 ')
  expect(view.getSnapshot().picker?.rows.model.map(row => row.id)).toEqual(['5'])
  expect(view.pickerKey({ key: 'ArrowLeft' }, true)).toBe(false)
  expect(view.pickerKey({ key: 'Enter', composing: true }, true)).toBe(false)
  view.pickerKey({ key: 'ArrowDown' }, true)
  expect(view.getSnapshot().picker?.path.modelId).toBe('5')
  expect(configure).not.toHaveBeenCalled()
  view.pickerKey({ key: 'Enter' }, true)
  expect(configure).toHaveBeenCalledWith({ cliId: 'local', supplierId: 'one', modelId: '5' })
  view.pickerKey({ key: 'Escape' }, false)
  expect(view.getSnapshot().picker).toBeNull()
})

it('skips disabled runtimes and commits a staged switch once together with the message', async () => {
  const { view, switchAndSend, submit } = setup()
  view.toggle('cli')
  view.pick('cli', 'offline', true)
  expect(view.getSnapshot().picker?.column).toBe('cli')
  view.pickerKey({ key: 'ArrowDown' }, false)
  expect(view.getSnapshot().picker?.path.cliId).toBe('other')
  expect(view.getSnapshot().picker?.applies).toBe('switchWithoutContext')
  view.pick('model', 'a', false)
  expect(view.getSnapshot().staged?.cliId).toBe('other')
  expect(view.getSnapshot().current).toEqual(initial)
  view.cancelSwitch()
  expect(view.getSnapshot().staged).toBeNull()
  view.toggle('cli')
  view.pick('cli', 'other', true)
  view.pick('model', 'b', false)
  switchAndSend.mockRejectedValueOnce(new Error('offline'))
  await view.submit('steer', 'enter')
  expect(view.getSnapshot().staged?.modelId).toBe('b')
  expect(view.getSnapshot().error?.message).toBe('offline')
  await Promise.all([view.submit('steer', 'enter'), view.submit('steer', 'click')])
  expect(switchAndSend).toHaveBeenCalledTimes(2)
  expect(switchAndSend).toHaveBeenLastCalledWith({ cliId: 'other', supplierId: 'other', modelId: 'b', strengthId: 'low' }, 'test')
  expect(submit).not.toHaveBeenCalled()
  expect(view.getSnapshot().staged).toBeNull()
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

it('projects only advertised efforts and labels and preserves failures independently', () => {
  const routes = {
    groups: [{ id: 'p', name: 'Test provider', models: [
      { id: 'm', name: 'Test', reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } },
    ] }],
    failures: [{ id: 'failed', name: 'Unavailable', message: 'failed to load' }],
  }
  const clis = clisOf(DEFAULT_COMPOSER_CONFIG, routes)
  expect(clis.map(cli => cli.availability)).toEqual(['ready', 'unavailable', 'unavailable'])
  expect(clis[0]?.suppliers[1]).toMatchObject({ status: 'unavailable', problem: 'failed to load' })
  expect(activeChoice(clis[0], { provider: 'p', model: 'm' })).toMatchObject({ supplierId: 'p', modelId: 'm', strengthId: 'low' })
  expect(clisOf({ clis: [] }, routes)).toEqual([])
})

it('derives occupancy and cumulative totals without charging reasoning twice or inventing cost', () => {
  const meter = {
    pressure: { projectedTokens: 70, pressureTokens: 51, contextWindow: 100 }, breakdown: undefined,
    stats: { steps: 4, turns: 2, llmMs: 300, toolMs: 150, ttftMs: 0, ttftSteps: 0, decodeMs: 0, decodeTokens: 0 },
    usage: { uncachedInputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 40, outputTokens: 5 },
  }
  const result = contextOf(meter)
  expect(result?.level).toBe('filling')
  expect(result?.session).toEqual({ tokens: 105, steps: 4, workDurationMs: 450, cacheHitPercent: 50 })
  meter.pressure.projectedTokens = 90
  expect(contextOf(meter)?.level).toBe('full')
  meter.pressure.contextWindow = 0
  expect(contextOf(meter)).toBeNull()
})

it('groups host projects, requests workspace changes and inserts editable starters only into empty drafts', () => {
  const { view, facts, update, setDraft, submit } = setup()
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
  expect(view.getSnapshot().quickStarts).toHaveLength(3)
  view.applyQuickStart('changes')
  expect(setDraft).toHaveBeenCalledWith('最近 7 天改了什么，有没有风险', 'first')
  expect(submit).not.toHaveBeenCalled()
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
  expect(recall.restore('host', { ...local, suppliers: local.suppliers.slice(0, 1) })).toEqual(initial)
})
