/**
 * Two windows on one real Host (review N1–N4): `CanvasStore` over the JSON storage backend, and in each window its
 * own `CanvasRecords` and `CanvasModel` following the store. What the Host sends a window waits until the test
 * delivers it, so one window can act on a view that misses the other window's change, as two real windows do.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context, type Plugin } from '@deepseek-ai/cordis'
import { CameraController } from '../src/client/camera-controller.ts'
import { CanvasModel } from '../src/client/canvas-model.ts'
import { gridType } from '../src/client/grid-kind.ts'
import { ValueSource } from '../src/client/observable.ts'
import { FREE_EXTENT } from '../src/extent.ts'
import { cardAreaOf } from '../src/layout/card-area.ts'
import { resolvePageCommand } from '../src/client/page-commands.ts'
import { WriteNumbering } from '../src/client/connection.ts'
import { CanvasRecords } from '../src/client/records.ts'
import { TypeRegistry } from '../src/client/registry.ts'
import { HOME_CAMERA, NO_INSETS, type AreaSize, type Camera } from '../src/layout/world.ts'
import type { CanvasChange, CanvasFollowFrame, CanvasId, CanvasRevision, CardId, ComponentId, WriteTicket } from '../src/types.ts'
import { INSTANT_MOTION, LOCAL_HOST, TEST_CARD_NAME_COPY, testCanvasCopy } from './support/memory-canvas.client.ts'
import { TEST_NOTE_KIND, testNoteType, testPluginIcons } from './support/test-note.client.ts'
import { NOWHERE_WAITING, recordingReport, unreachable } from './support/waiting-writes.client.ts'
import type { WaitingWrites } from '../src/client/records.ts'

const contexts: Context[] = []
const follows: AbortController[] = []

afterEach(async () => {
  for (const follow of follows.splice(0)) follow.abort()
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

const reasons = { noFocus: () => 'no focus', closing: () => 'closing', noRefresh: () => 'no refresh' }

/** The Host's `canvasStore` as this test drives it, called directly rather than over the Remote. */
interface HostCanvasStore {
  write(changes: readonly CanvasChange[], ticket: WriteTicket): Promise<CanvasRevision>
  follow(signal: AbortSignal): AsyncIterable<CanvasFollowFrame>
  ensureCanvas(name: string, color: string): Promise<CanvasId>
}

// The Host half and its storage compile in the Host program and the window half in the browser program; this test is
// the one place both run together, so it loads the Host half at run time and names only what it calls on it.
const HOST_MODULES = {
  store: '../src/index.ts',
  storage: '@deepseek-ai/dsh-storage',
  json: '@deepseek-ai/dsh-storage-json',
  domain: '@deepseek-ai/dsh-storage-domain',
} as const

/** A plugin that is a module's default export, loaded at run time. */
async function defaultOf(specifier: string): Promise<Plugin> {
  return ((await import(specifier)) as { readonly default: Plugin }).default
}

/** A plugin that is a whole module, loaded at run time; the storage backends are plugins as modules. */
async function moduleOf(specifier: string): Promise<Plugin> {
  return (await import(specifier)) as Plugin
}

/** A Host with the real JSON backend under `root`, so every write is encoded, stored and read back after a restart. */
async function startHost(root = mkdtempSync(join(tmpdir(), 'oa-canvas-windows-'))): Promise<HostCanvasStore> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(await defaultOf(HOST_MODULES.storage))
  await ctx.plugin(await moduleOf(HOST_MODULES.json), { root })
  await ctx.plugin(await moduleOf(HOST_MODULES.domain), { backend: 'json' })
  const dispose = (): void => {}
  ctx.provide('typert', {
    lookups: { configure: () => dispose },
    contexts: { configureHost: () => dispose },
    resources: { register: vi.fn(() => dispose) },
  } as never)
  await ctx.plugin(await defaultOf(HOST_MODULES.store))
  return new Promise<HostCanvasStore>((resolve) => {
    ctx.inject(['canvasStore'] as never, (scope: unknown) => { resolve((scope as { readonly canvasStore: HostCanvasStore }).canvasStore) })
  })
}

/** What the Host has stored now. */
async function storedOf(store: HostCanvasStore) {
  const controller = new AbortController()
  for await (const frame of store.follow(controller.signal)) {
    controller.abort()
    if (frame.type === 'baseline') return frame.value
  }
  throw new Error('no baseline')
}

/** One window: its records and model, and the frames the Host sent it that the test has not delivered yet. */
interface CanvasWindow {
  readonly model: CanvasModel
  readonly records: CanvasRecords
  /** Hand the window everything the Host sent it so far. */
  deliver(): Promise<void>
  /** Errors the next writes of this window fail with instead of reaching the Host, one per write. */
  readonly refusals: Error[]
  /**
   * Replies the next writes lose after the Host stored them, one per write, as a failed POST does; `followFirst`
   * hands the window the Host's frames before it hears of the failure, otherwise they wait for `deliver`.
   */
  readonly lostReplies: { readonly error: Error; readonly followFirst: boolean }[]
}

async function openWindow(store: HostCanvasStore, canvasId: CanvasId, name: string, waiting?: WaitingWrites): Promise<CanvasWindow> {
  const inbox: CanvasFollowFrame[] = []
  const refusals: Error[] = []
  const lostReplies: CanvasWindow['lostReplies'][number][] = []
  // Numbered the way the browser end numbers them (connection.ts), so the Host takes each window's writes in order.
  const numbering = new WriteNumbering(name)
  const records = new CanvasRecords({
    ticket: () => numbering.next(),
    send: async (changes, ticket) => {
      const refusal = refusals.shift()
      if (refusal !== undefined) throw refusal
      const revision = await store.write(changes, ticket)
      const loss = lostReplies.shift()
      if (loss === undefined) return revision
      if (loss.followFirst) await deliver()
      throw loss.error
    },
    answered: (ticket) => { numbering.answered(ticket.seq) },
  }, () => Date.now(), waiting ?? NOWHERE_WAITING)
  const follow = new AbortController()
  follows.push(follow)
  void (async () => {
    for await (const frame of store.follow(follow.signal)) inbox.push(frame)
  })().catch((error: unknown) => {
    // A follow ends with an abort when the test is over; anything else fails the run.
    if (!follow.signal.aborted) throw error
  })
  const deliver = async (): Promise<void> => {
    // The stream hands frames over on later turns; let it catch up with the Host first.
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    for (const frame of inbox.splice(0)) {
      if (frame.type === 'baseline') records.replace(frame.value, frame.revision)
      else records.confirm(frame.change, frame.revision)
    }
  }
  await deliver()
  let next = 0
  const registry = new TypeRegistry(testPluginIcons())
  registry.register(gridType(() => 'New tab'))
  const camera = new CameraController({
    camera: new ValueSource<Camera>(HOME_CAMERA),
    area: new ValueSource<AreaSize>({ width: 1000, height: 800 }),
    insets: () => NO_INSETS,
    extent: () => FREE_EXTENT,
    cardArea: () => cardAreaOf({ width: 1000, height: 800 }, NO_INSETS),
    onLocked: () => {},
    isLocked: () => false,
    worldCards: () => [],
    motion: INSTANT_MOTION,
  })
  const model = new CanvasModel({
    records,
    canvas: new ValueSource(canvasId),
    registry,
    localHost: LOCAL_HOST,
    camera,
    extent: new ValueSource(FREE_EXTENT),
    hasStartingView: () => false,
    notifyUnsupported: () => {},
    cardNameCopy: TEST_CARD_NAME_COPY,
    placeCopy: testCanvasCopy,
    newId: () => `${name}-${String(++next)}`,
  })
  model.registerType(testNoteType())
  return { model, records, deliver, refusals, lostReplies }
}

/** Two windows that both show a card with these tabs; the last tab is the one the card shows. */
async function twoWindowsWithCard(notes: readonly string[]) {
  const store = await startHost()
  const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
  const [a, b] = [await openWindow(store, canvasId, 'a'), await openWindow(store, canvasId, 'b')]
  const tabs: ComponentId[] = []
  let cardId: CardId | undefined
  for (const note of notes) {
    const component = { kind: TEST_NOTE_KIND, mode: 'state', state: { note } } as const
    const opened = cardId === undefined
      ? await a.model.createCard({ first: component, userInitiated: false })
      : await a.model.addComponent(cardId, component, { userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    cardId = opened.cardId
    tabs.push(opened.componentId)
  }
  if (cardId === undefined) throw new Error('no card')
  await a.deliver()
  await b.deliver()
  const tab = (index: number): ComponentId => {
    const id = tabs[index]
    if (id === undefined) throw new Error(`no tab ${String(index)}`)
    return id
  }
  return { store, a, b, cardId, tab }
}

describe('two windows on one real Host', () => {
  it('N1: keeps every tab of a card another window closed when this window closes one from an old view', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y'])
    const [x, y] = [tab(0), tab(1)]
    expect(await b.model.close(cardId)).toBe(true)
    // A has not seen B close the card, and closes x, the tab it does not show.
    await expect(a.model.close(x)).rejects.toThrow('is closed')
    const stored = await storedOf(store)
    expect(stored.cards).toMatchObject([{ id: cardId, status: 'closed' }])
    expect(stored.components.map(component => component.id).toSorted()).toEqual([x, y].toSorted())
    await a.deliver()
    expect(a.model.cards.getSnapshot()).toMatchObject([{ id: cardId, status: 'closed', componentIds: [x, y] }])
  })

  it('N2: lets go of the focus once another window shows a different tab, so ⌘W closes nothing hidden', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y'])
    const [x, y] = [tab(0), tab(1)]
    a.model.focus({ cardId, componentId: y }, false)
    expect(resolvePageCommand('close', a.model, reasons).status).toBe('handled')
    await b.model.selectTab(cardId, x)
    await a.deliver()
    expect(a.model.focused.getSnapshot()).toBeUndefined()
    expect(resolvePageCommand('close', a.model, reasons)).toEqual({ status: 'blocked', reason: 'no focus' })
    a.model.focus({ cardId, componentId: y }, false)
    expect(a.model.focused.getSnapshot()).toBeUndefined()
    expect((await storedOf(store)).components.map(component => component.id).toSorted()).toEqual([x, y].toSorted())
  })

  it('N2: does nothing when the tab is hidden between deciding ⌘W and running it', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y'])
    const [x, y] = [tab(0), tab(1)]
    a.model.focus({ cardId, componentId: y }, false)
    const resolution = resolvePageCommand('close', a.model, reasons)
    if (resolution.status !== 'handled') throw new Error('not handled')
    await b.model.selectTab(cardId, x)
    await a.deliver()
    resolution.run()
    await a.deliver()
    expect((await storedOf(store)).components.map(component => component.id).toSorted()).toEqual([x, y].toSorted())
  })

  it('N3: keeps a size another window set while this window dragged the card, and a place set while it resized', async () => {
    const { store, a, b, cardId } = await twoWindowsWithCard(['x'])
    await b.model.moveCard(cardId, { w: 470 })
    // A still shows the old width and drops the card it was dragging: only its place goes.
    await a.model.moveCard(cardId, { x: 152, y: 150 })
    expect((await storedOf(store)).cards).toMatchObject([{ x: 152, y: 150, w: 470 }])
    await b.model.moveCard(cardId, { x: 600 })
    // A resized from the right edge on the old view: only its width goes.
    await a.model.moveCard(cardId, { w: 520 })
    expect((await storedOf(store)).cards).toMatchObject([{ x: 600, y: 150, w: 520 }])
    await a.deliver()
    await b.deliver()
    for (const window of [a, b]) expect(window.model.cards.getSnapshot()).toMatchObject([{ rect: { x: 600, y: 150, w: 520 } }])
  })

  it('keeps a card\'s name one window gave while another folded its strip from an old view, and the other way round', async () => {
    const { store, a, b, cardId } = await twoWindowsWithCard(['x', 'y'])
    await b.model.renameCard(cardId, '修登录')
    // A has not seen the name and folds the strip: only the fold goes.
    await a.model.collapseTabStrip(cardId, true)
    expect((await storedOf(store)).cards).toMatchObject([{ name: '修登录', tabStripCollapsed: true }])
    await a.deliver()
    await b.deliver()
    await b.model.collapseTabStrip(cardId, false)
    // A has not seen B open the strip and clears the name: only the name goes, the strip stays open.
    await a.model.renameCard(cardId, '')
    const [stored] = (await storedOf(store)).cards
    expect(stored).not.toHaveProperty('name')
    expect(stored).not.toHaveProperty('tabStripCollapsed')
    await a.deliver()
    await b.deliver()
    for (const window of [a, b]) {
      expect(window.model.cardNameOf(cardId)?.name).toBe(window.model.tabsCardNameOf(cardId))
      expect(window.model.cardNameOf(cardId)?.namedBy).toBeDefined()
    }
  })

  it('N4: closes the card when two windows close its two tabs from the same old view', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y'])
    const [x, y] = [tab(0), tab(1)]
    await Promise.all([a.model.close(x), b.model.close(y)])
    const stored = await storedOf(store)
    // The close that comes second finds its tab the card's last, and closes the card with that tab kept in it.
    const kept = stored.components.map(component => component.id)
    expect(kept).toHaveLength(1)
    expect([x, y]).toContain(kept[0])
    expect(stored.cards).toEqual([expect.objectContaining({ id: cardId, status: 'closed', selected: kept[0] })])
    await a.deliver()
    await b.deliver()
    for (const window of [a, b]) {
      expect(window.model.drawn.getSnapshot()).toEqual([])
      expect(window.model.cards.getSnapshot()).toMatchObject([{ id: cardId, status: 'closed', componentIds: kept }])
    }
  })

  it('N4: never leaves the card showing a tab another window closed', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y', 'z'])
    const [x, y, z] = [tab(0), tab(1), tab(2)]
    // B thinks y comes after z closes; A already closed y.
    await a.model.close(y)
    await b.model.close(z)
    const stored = await storedOf(store)
    expect(stored.components.map(component => component.id)).toEqual([x])
    expect(stored.cards).toMatchObject([{ id: cardId, status: 'open', selected: x }])
    await b.deliver()
    expect(b.model.drawn.getSnapshot()).toMatchObject([{ selected: x }])
  })

  it('does not bring back a tab another window closed: no new state, no selecting it', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x', 'y'])
    const [x, y] = [tab(0), tab(1)]
    await b.model.close(x)
    await expect(a.model.setState(x, { note: 'late' })).resolves.toEqual({ status: 'rejected', reason: 'refused' })
    await expect(a.model.selectTab(cardId, x)).rejects.toThrow('has no tab')
    const stored = await storedOf(store)
    expect(stored.components.map(component => component.id)).toEqual([y])
    expect(stored.cards).toMatchObject([{ selected: y }])
  })

  it('does not add a tab to a card another window closed, nor move or raise it', async () => {
    const { store, a, b, cardId, tab } = await twoWindowsWithCard(['x'])
    const x = tab(0)
    const before = (await storedOf(store)).cards[0]
    expect(await b.model.close(cardId)).toBe(true)
    const late = { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'late' } } as const
    await expect(a.model.addComponent(cardId, late, { userInitiated: false })).rejects.toThrow('is closed')
    await expect(a.model.moveCard(cardId, { x: 900 })).rejects.toThrow('is closed')
    const stored = await storedOf(store)
    expect(stored.components.map(component => component.id)).toEqual([x])
    expect(stored.cards).toMatchObject([{ status: 'closed', x: before?.x }])
  })

  it('R5: takes back the pending card when its first tab cannot land, and nothing comes back after a restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-windows-'))
    const store = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const a = await openWindow(store, canvasId, 'a')
    const init = Promise.withResolvers<{ readonly note: string }>()
    let signal: AbortSignal | undefined
    const spot = { x: 313, y: 12 }
    const opening = a.model.createCard({
      at: spot,
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: (given) => { signal = given; return init.promise } },
      userInitiated: false,
    })
    await vi.waitFor(() => { expect(signal).toBeDefined() })
    const [pending] = (await storedOf(store)).cards
    expect(pending).toMatchObject({ status: 'pending' })
    a.refusals.push(new Error('refused by the Host'))
    init.resolve({ note: 'x' })
    await expect(opening).rejects.toThrow('refused by the Host')
    expect(signal?.aborted).toBe(true)
    await vi.waitFor(async () => { expect((await storedOf(store)).cards).toEqual([]) })
    expect((await storedOf(store)).components).toEqual([])
    await a.deliver()
    expect(a.model.drawn.getSnapshot()).toEqual([])
    expect(a.model.cards.getSnapshot()).toEqual([])
    // Nothing left takes the spot: a card made there now lands where the failed one stood.
    const again = await a.model.createCard({ at: spot, userInitiated: false })
    if (again.status !== 'opened') throw new Error('no grid card')
    expect((await storedOf(store)).cards).toMatchObject([{ id: again.cardId, x: pending?.x, y: pending?.y, status: 'open' }])
    const restarted = await startHost(root)
    expect((await storedOf(restarted)).cards).toMatchObject([{ id: again.cardId }])
  })

  it.each([true, false])('S3: keeps a card whose tab landed though the reply was lost (frames first: %s)', async (followFirst) => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-windows-'))
    const store = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const a = await openWindow(store, canvasId, 'a')
    const init = Promise.withResolvers<{ readonly note: string }>()
    let started = false
    const opening = a.model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => { started = true; return init.promise } },
      userInitiated: false,
    })
    await vi.waitFor(() => { expect(started).toBe(true) })
    a.lostReplies.push({ error: new Error('POST failed'), followFirst })
    init.resolve({ note: 'landed' })
    await expect(opening).rejects.toThrow('POST failed')
    await a.deliver()
    // Give the take-back a turn to reach the Host before reading what it stores.
    await vi.waitFor(async () => { expect((await storedOf(store)).cards).toMatchObject([{ status: 'open' }]) })
    await a.deliver()
    const stored = await storedOf(store)
    expect(stored.components.map(component => component.state)).toEqual([{ note: 'landed' }])
    expect(a.model.cards.getSnapshot()).toMatchObject([{ status: 'open', componentIds: [stored.components[0]?.id] }])
    const restarted = await startHost(root)
    expect((await storedOf(restarted)).cards).toMatchObject([{ status: 'open' }])
  })

  it('S3: takes back the pending card when the reply of its own write was lost', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-windows-'))
    const store = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const a = await openWindow(store, canvasId, 'a')
    a.lostReplies.push({ error: new Error('POST failed'), followFirst: false })
    let started = false
    const opening = a.model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => { started = true; return Promise.resolve({ note: 'never' }) } },
      userInitiated: false,
    })
    await expect(opening).rejects.toThrow('POST failed')
    expect(started).toBe(false)
    await vi.waitFor(async () => { expect((await storedOf(store)).cards).toEqual([]) })
    await a.deliver()
    expect(a.model.cards.getSnapshot()).toEqual([])
    const restarted = await startHost(root)
    expect((await storedOf(restarted)).cards).toEqual([])
  })
})

describe('a write whose answer was lost while the Host went away (S16 三)', () => {
  it('goes again under its first number once the Host is back, and the Host takes it as the write it applied: stored once, answered as then', async () => {
    const store = await startHost()
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const report = recordingReport()
    const window = await openWindow(store, canvasId, 'left', { store: { save: () => {} }, report, limit: 200, retryLater: (run) => { setTimeout(run, 0) } })
    // Applied by the Host, its answer lost on the way back: a second application would be refused as already there.
    window.lostReplies.push({ error: unreachable(), followFirst: false })
    const made = window.records.write([{ type: 'create-canvas', id: 'second' as CanvasId, name: 'Second', color: 'red' }])
    const settled = vi.fn()
    made.then(settled, settled)
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(settled).not.toHaveBeenCalled()
    expect(window.records.getSnapshot().canvases.get('second')).toMatchObject({ name: 'Second' })
    // The Host's frames say it is back: the write goes again under the same number.
    await window.deliver()
    await expect(made).resolves.toBeUndefined()
    expect(report.told).toEqual([])
    expect((await storedOf(store)).canvases.filter(canvas => canvas.id === 'second')).toHaveLength(1)
  })
})
