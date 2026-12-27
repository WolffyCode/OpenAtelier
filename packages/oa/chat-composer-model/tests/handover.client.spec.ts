// @vitest-environment jsdom
/** Choosing somebody else for a conversation that already started: noted at once, settled by the next message. */
import { beforeEach, expect, it, vi } from 'vitest'
import { Recall, resolveCli } from '../src/catalog.ts'
import { ComposerSession, type Facts, type Source } from '../src/session.ts'
import { Surface } from '../src/surface.ts'
import type { Choice, Mode, SupplierEntry } from '../src/index.ts'

const mode = (id: string, level: NonNullable<Mode['level']>): Mode =>
  ({ id, label: id, level, dangerous: false, requiresConfirmation: false, isSelected: false })
const supplier = (id: string, more: Partial<SupplierEntry> = {}): SupplierEntry =>
  ({ id, label: id, official: id === 'own', models: [{ id: 'm1', label: 'M1' }, { id: 'm2', label: 'M2' }], ...more })
const cli = (id: string, suppliers: readonly SupplierEntry[], modes: readonly Mode[]) => resolveCli({
  id, label: id, availability: 'ready', capabilities: ['configure'], models: [], modes, suppliers,
})
const claude = cli('claude', [supplier('own'), supplier('relay'), supplier('away', { isElsewhere: true })], [mode('ask', 'ask-always'), mode('free', 'never-ask')])
const codex = cli('codex', [supplier('own')], [mode('careful', 'ask-always'), mode('all', 'never-ask')])
const current = { cliId: 'claude', supplierId: 'own', modelId: 'm1', modeId: 'free' }

beforeEach(() => { localStorage.clear() })

function setup(more: Partial<Facts> = {}) {
  const facts: Facts = {
    current, phase: 'idle', loading: false, saving: false, busy: false, blocked: false, isCommandRunning: false, isStarting: false, canSwitch: true,
    error: null, clis: [claude, codex], draft: '', attachments: false, enterKeys: { plain: 'steer', accelerated: 'queue' },
    meter: { pressure: undefined, breakdown: undefined, stats: undefined, usage: undefined },
    places: { sessionId: 's' as never, hostId: 'host', hosts: [{ id: 'host', name: 'Device', isLocal: true, online: true }], workspaces: [] }, ...more,
  }
  let publish = () => {}
  const plan = vi.fn((to: Choice | undefined) => {
    if (to === undefined) delete facts.move
    else facts.move = { to, phase: 'chosen' }
    publish()
  })
  const configure = vi.fn(async () => {})
  const source: Source = {
    read: () => facts, subscribe(listener) { publish = listener; return () => { publish = () => {} } },
    findHold: () => undefined, refresh: async () => {}, setDraft: () => {}, setSwitch: vi.fn(), configure, plan,
  }
  const recall = new Recall()
  const session = new ComposerSession(source, recall)
  const view = new Surface(session, 'first', () => {})
  return { view, facts, plan, configure, recall, session, update: () => { publish() } }
}

it('notes another CLI at once with its first listed mode, and changes nothing yet', () => {
  const { view, plan, configure } = setup()
  view.toggle('cli')
  view.pick('cli', 'codex')
  expect(plan).toHaveBeenLastCalledWith({ cliId: 'codex', supplierId: 'own', modelId: 'm1', modeId: 'careful' })
  const { picker, chosen, handover, current: now } = view.getSnapshot()
  expect(picker).toMatchObject({ applies: 'handover', handover: { name: 'codex', isOfficial: false } })
  expect([chosen?.cli.id, now?.cliId, handover?.phase]).toEqual(['codex', 'claude', 'chosen'])
  expect(configure).not.toHaveBeenCalled()
  // Back with the one it is with, there is nothing to move any more.
  view.pick('cli', 'claude')
  expect(plan).toHaveBeenLastCalledWith(undefined)
  expect(view.getSnapshot().handover).toBeNull()
  expect(configure).not.toHaveBeenCalled()
})

it('keeps the mode chosen for whoever goes on, and says when it starts stricter', () => {
  const { view, plan, facts, update } = setup({ clis: [claude, cli('codex', codex.suppliers, [mode('careful', 'ask-always'), mode('some', 'reviewed')])] })
  view.toggle('cli')
  view.pick('cli', 'codex')
  expect(view.getSnapshot().handover?.stricterMode).toBe('careful')
  view.selectMode('some')
  view.pick('model', 'm2')
  expect(plan).toHaveBeenLastCalledWith({ cliId: 'codex', supplierId: 'own', modelId: 'm2', modeId: 'some' })
  facts.tasks = 2
  update()
  expect(view.getSnapshot().handover).toMatchObject({ tasks: 2, stricterMode: 'some' })
})

it('keeps planning off when a staged Claude permission change is followed by a model pick', () => {
  const target = { ...claude, id: 'claude-code' }
  const { view, recall, plan, configure } = setup({ clis: [claude, target] })
  const destination = { ...current, cliId: target.id }
  recall.remember('host', destination, { configId: 'plan_mode', value: true })
  view.open('cli')
  view.pick('cli', target.id)
  view.selectMode('free')
  view.pick('model', 'm2')
  expect(plan).toHaveBeenLastCalledWith({
    ...destination, modelId: 'm2', config: [{ configId: 'plan_mode', value: false }],
  })
  expect(configure).not.toHaveBeenCalled()
  expect(recall.savedSwitches('host', destination)).toEqual([{ configId: 'plan_mode', value: true }])
})

it('hands over to a connection that keeps its conversations elsewhere, and changes to any other at once', async () => {
  const { view, plan, configure } = setup()
  view.toggle('supplier')
  view.pick('supplier', 'relay')
  expect(view.getSnapshot().picker?.applies).toBe('otherSupplier')
  expect(plan).not.toHaveBeenCalled()
  view.pick('model', 'm2')
  await Promise.resolve()
  expect(configure).toHaveBeenCalledExactlyOnceWith({ ...current, supplierId: 'relay', modelId: 'm2', modeId: 'ask' })
  view.toggle('supplier')
  view.pick('supplier', 'away')
  expect(view.getSnapshot().handover).toMatchObject({ phase: 'chosen', name: 'away' })
})

it('shows the one it stays with after it failed', () => {
  const to = { cliId: 'codex', supplierId: 'own', modelId: 'm1', modeId: 'all' }
  const { view, plan } = setup({ move: { to, phase: 'failed' } })
  expect(view.getSnapshot().chosen?.cli.id).toBe('claude')
  expect(view.getSnapshot().handover).toMatchObject({ phase: 'failed', name: 'codex', from: 'claude' })
  view.retrySwitch()
  expect(plan).toHaveBeenLastCalledWith(to)
  view.cancelSwitch()
  expect(plan).toHaveBeenLastCalledWith(undefined)
})

it('says what sending does to the turn, for a message and not for a command', () => {
  const { view, facts, update } = setup({ phase: 'running', draft: 'one more' })
  expect(view.getSnapshot().sends).toBe('steer')
  facts.move = { to: { cliId: 'codex', supplierId: 'own', modelId: 'm1', modeId: 'all' }, phase: 'chosen' }
  update()
  expect(view.getSnapshot().sends).toBe('queueFor')
  facts.draft = '/compact'
  update()
  expect(view.getSnapshot().sends).toBeNull()
})

it.each([
  ['draft selects a mode', 'draft', 'relay', false, true],
  ['draft applies a profile', 'draft', 'relay', true, true],
  ['same provider selects a mode', 'idle', 'own', false, true],
  ['same provider applies a profile', 'idle', 'own', true, true],
  ['immediate move', 'idle', 'relay', false, false],
  ['immediate profile move', 'idle', 'relay', true, false],
  ['staged override', 'idle', 'away', false, false],
  ['staged profile', 'idle', 'away', true, false],
] as const)('%s persists only independent choices', async (_, phase, supplierId, preset, persists) => {
  const { recall, session, plan, configure } = setup({ phase })
  const choice = { ...current, supplierId, modeId: 'ask' }
  recall.remember('host', { ...choice, modeId: 'free' }, { configId: 'fast', value: true })
  recall.remember('host', { ...choice, modeId: 'free' })
  const config = [{ configId: 'fast', value: false }]
  const picked = preset ? { ...choice, profile: { id: 'p', revision: '1' }, config } : choice
  session.commit(picked, true)
  await Promise.resolve()
  expect(supplierId === 'away' ? plan : configure).toHaveBeenCalledWith(expect.objectContaining(picked))
  const next = new Recall()
  expect(next.restore('host', claude, supplierId)?.modeId).toBe(persists ? 'ask' : 'free')
  expect(next.savedSwitches('host', choice)).toEqual([{ configId: 'fast', value: !(preset && persists) }])
})

it('uses a staged override only for that move, and remembers a new selection after it arrives', async () => {
  const { recall, facts, session, plan, update } = setup()
  const target = { ...current, supplierId: 'away', modeId: 'ask' }
  recall.remember('host', target)
  session.commit({ ...target, modeId: 'free' }, true)
  expect(plan).toHaveBeenLastCalledWith({ ...target, modeId: 'free' })
  expect(recall.restore('host', claude, 'away')?.modeId).toBe('ask')
  delete facts.move
  facts.current = target
  update()
  session.commit({ ...target, modeId: 'free' }, true)
  await Promise.resolve()
  expect(new Recall().restore('host', claude, 'away')?.modeId).toBe('free')
})
