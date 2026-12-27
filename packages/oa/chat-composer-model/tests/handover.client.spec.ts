// @vitest-environment jsdom
/** Choosing somebody else for a conversation that already started: noted at once, settled by the next message. */
import { expect, it, vi } from 'vitest'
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
    findHold: () => undefined, refresh: async () => {}, setDraft: () => {}, configure, plan,
  }
  const view = new Surface(new ComposerSession(source, new Recall()), 'first', () => {})
  return { view, facts, plan, configure, update: () => { publish() } }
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
