import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import CanvasStore from '../src/index.ts'
import { OA_CANVAS_WRITE_REFUSED, OA_CANVAS_WRITE_STALE, OA_CANVAS_WRITE_TICKET_REFUSED } from '../src/error-codes.ts'
import { MISSING_WRITE_PATIENCE_MS } from '../src/host/ordered-writes.ts'
import { newComponentRecord } from '../src/records.ts'
import { canvasDomain } from '../src/host/domain.ts'
import type {
  CanvasChange, CanvasFollowFrame, CanvasId, CanvasRecord, CardId, CardRecord, ComponentId, WriteTicket,
} from '../src/types.ts'

const contexts: Context[] = []

afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

/** A Host with the real JSON backend under `root`, so writes are encoded to disk and read back on restart. */
async function startHost(root: string): Promise<{ ctx: Context; store: CanvasStore }> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const dispose = (): void => {}
  ctx.provide('typert', {
    lookups: { configure: () => dispose },
    contexts: { configureHost: () => dispose },
    resources: { register: vi.fn(() => dispose) },
  } as never)
  await ctx.plugin(CanvasStore)
  const store = await new Promise<CanvasStore>((resolve) => { ctx.inject(['canvasStore'], (scope) => { resolve(scope.canvasStore) }) })
  return { ctx, store }
}

/** Store canvases straight into the domain under `root`, as a later phase's canvas list would have. */
async function seedCanvases(root: string, canvases: readonly CanvasRecord[]): Promise<void> {
  const ctx = new Context()
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const storage = await new Promise<Context['storageDomain']>((resolve) => { ctx.inject(['storageDomain'], (scope) => { resolve(scope.storageDomain) }) })
  const domain = await storage.open(canvasDomain)
  for (const canvas of canvases) await domain.table('canvases').put(canvas.id, canvas)
  await domain.close()
  await ctx.fiber.dispose()
}

async function restart(ctx: Context, root: string): Promise<CanvasStore> {
  contexts.splice(contexts.indexOf(ctx), 1)
  await ctx.fiber.dispose()
  return (await startHost(root)).store
}

async function baselineOf(store: CanvasStore) {
  const controller = new AbortController()
  for await (const frame of store.follow(controller.signal)) {
    controller.abort()
    if (frame.type === 'baseline') return frame.value
  }
  throw new Error('no baseline')
}

const cardId = brandString<CardId>('card-1')
const componentId = brandString<ComponentId>('component-1')

function cardOf(canvasId: CanvasId, fields: Partial<CardRecord> = {}): CardRecord {
  return { id: cardId, canvasId, x: 10, y: 20, w: 300, h: 200, z: 1, status: 'open', ...fields }
}

let lastSeq = 0

/** The ticket of a test's next write: one writer whose earlier writes all had their answers, so none waits. */
function nextTicket(): WriteTicket {
  lastSeq += 1
  return { writer: 'store-spec', seq: lastSeq, answeredThrough: lastSeq - 1 }
}

describe('canvas store', () => {
  it('keeps the defaults over a restart in the store there was before them, tells every window, and drops them once as shipped', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-'))
    const canvasId = brandString<CanvasId>('before')
    await seedCanvases(root, [{ id: canvasId, name: 'Before', color: 'purple', order: 0, status: 'open' }])
    const { ctx, store } = await startHost(root)
    expect(await baselineOf(store)).not.toHaveProperty('defaults')
    await store.write([{ type: 'defaults-patch', fields: { mode: 'right' } }], nextTicket())
    const reopened = await restart(ctx, root)
    const baseline = await baselineOf(reopened)
    expect(baseline.defaults).toEqual({ id: 'new-canvas', mode: 'right' })
    expect(baseline.canvases.map(canvas => canvas.id)).toEqual([canvasId])
    await reopened.write([{ type: 'defaults-patch', fields: { mode: null } }], nextTicket())
    expect(await baselineOf(reopened)).not.toHaveProperty('defaults')
  })

  it('creates one first canvas however many windows ask at once', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const [first, second] = await Promise.all([store.ensureCanvas('Canvas 1', 'blue'), store.ensureCanvas('Other', 'red')])
    expect(second).toBe(first)
    const baseline = await baselineOf(store)
    expect(baseline.canvases).toEqual([{ id: first, name: 'Canvas 1', color: 'blue', order: 0, isDefault: true, status: 'open' }])
  })

  it('writes in order, follows each change and reads it back after a restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const controller = new AbortController()
    const frames: CanvasFollowFrame[] = []
    const reading = (async () => {
      for await (const frame of store.follow(controller.signal)) {
        frames.push(frame)
        if (frames.length === 4) controller.abort()
      }
    })()
    const component = newComponentRecord({ id: componentId, cardId, order: 0, kind: 'test.note', state: { text: 'a' } })
    const changes: CanvasChange[] = [
      { type: 'card', value: cardOf(canvasId, { status: 'pending' }) },
      { type: 'component', value: component },
      { type: 'card-patch', id: cardId, fields: { status: 'open', selected: componentId } },
    ]
    const written = await store.write(changes, nextTicket())
    await reading
    const [first, ...commits] = frames
    if (first?.type !== 'baseline') throw new Error('no baseline')
    expect(commits.map(frame => frame.type === 'commit' ? frame.change : undefined)).toEqual([
      { type: 'card', value: cardOf(canvasId, { status: 'pending' }) },
      { type: 'component', value: component },
      { type: 'card', value: cardOf(canvasId, { selected: componentId }) },
    ])
    expect(commits.map(frame => frame.revision)).toEqual([1, 2, 3].map(step => ({ ...first.revision, seq: first.revision.seq + step })))
    expect(written).toEqual(commits.at(-1)?.revision)
    expect(component.release).toBe('none')
    const reopened = await restart(ctx, root)
    const baseline = await baselineOf(reopened)
    expect((await reopened.write([], nextTicket())).epoch).not.toBe(written.epoch)
    expect(baseline.cards).toEqual([cardOf(canvasId, { selected: componentId })])
    expect(baseline.components).toEqual([component])
  })

  it('deletes a pending card closed before its first tab, and rejects a record that breaks its schema without writing it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    await store.write([{ type: 'card', value: cardOf(canvasId, { status: 'pending' }) }], nextTicket())
    const broken = cardOf(canvasId, { id: brandString<CardId>('broken'), w: -1 })
    await expect(store.write([{ type: 'card', value: broken }], nextTicket())).rejects.toThrow()
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { status: 'pending' })])
    await store.write([{ type: 'close-card', id: cardId }], nextTicket())
    expect((await baselineOf(store)).cards).toEqual([])
  })

  it('applies a card patch to the stored card and keeps the fields it does not carry', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    await store.write([{ type: 'card', value: cardOf(canvasId, { status: 'closed', closedAt: 4 }) }], nextTicket())
    await store.write([{ type: 'card-patch', id: cardId, fields: { status: 'open', closedAt: null, z: 3 } }], nextTicket())
    await store.write([{ type: 'card-patch', id: cardId, fields: { x: 50 } }], nextTicket())
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { status: 'open', z: 3, x: 50 })])
  })

  it('applies a window\'s writes by their number when the later one arrives first, so the last move is what stays', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    await store.write([{ type: 'card', value: cardOf(canvasId) }], nextTicket())
    const writer = 'window-moving'
    const movedBack = store.write([{ type: 'card-patch', id: cardId, fields: { x: 10 } }], { writer, seq: 2, answeredThrough: 0 })
    const moved = store.write([{ type: 'card-patch', id: cardId, fields: { x: 300 } }], { writer, seq: 1, answeredThrough: 0 })
    const [movedAt, movedBackAt] = await Promise.all([moved, movedBack])
    expect(movedBackAt.seq).toBeGreaterThan(movedAt.seq)
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { x: 10 })])
    // A second copy of write 1 changes nothing and gets write 1's own outcome.
    expect(await store.write([{ type: 'card-patch', id: cardId, fields: { x: 999 } }], { writer, seq: 1, answeredThrough: 0 }))
      .toEqual(movedAt)
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { x: 10 })])
  })

  it('refuses a write whose ticket no window sends, storing nothing of it, and takes the window\'s next write', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const writer = 'window-forged'
    await store.write([{ type: 'card', value: cardOf(canvasId) }], { writer, seq: 1, answeredThrough: 0 })
    const moved = (x: number) => [{ type: 'card-patch', id: cardId, fields: { x } }] as const
    const refused = { code: OA_CANVAS_WRITE_TICKET_REFUSED }
    await expect(store.write(moved(300), { writer, seq: 1e12 + 1, answeredThrough: 1e12 })).rejects.toMatchObject(refused)
    await expect(store.write(moved(300), { writer, seq: 1.5, answeredThrough: 1 })).rejects.toMatchObject(refused)
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId)])
    await store.write(moved(10), { writer, seq: 2, answeredThrough: 1 })
    expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { x: 10 })])
  })

  it('refuses a write that comes after the later ones went in without it, storing nothing of it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
      const { store } = await startHost(root)
      const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
      await store.write([{ type: 'card', value: cardOf(canvasId) }], nextTicket())
      const writer = 'window-slow'
      const later = store.write([{ type: 'card-patch', id: cardId, fields: { x: 10 } }], { writer, seq: 2, answeredThrough: 0 })
      await vi.advanceTimersByTimeAsync(MISSING_WRITE_PATIENCE_MS)
      await later
      const late = store.write([{ type: 'card-patch', id: cardId, fields: { x: 300 } }], { writer, seq: 1, answeredThrough: 0 })
      await expect(late).rejects.toMatchObject({ code: OA_CANVAS_WRITE_STALE })
      expect((await baselineOf(store)).cards).toEqual([cardOf(canvasId, { x: 10 })])
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses moving, raising or reselecting a closed or missing card, and stores nothing of that write', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const closed = cardOf(canvasId, { status: 'closed', closedAt: 4 })
    await store.write([{ type: 'card', value: closed }], nextTicket())
    const other = cardOf(canvasId, { id: brandString<CardId>('other') })
    await expect(store.write([{ type: 'card', value: other }, { type: 'card-patch', id: cardId, fields: { x: 9, z: 7 } }], nextTicket()))
      .rejects.toThrow('is closed')
    await expect(store.write([{ type: 'card-patch', id: brandString<CardId>('gone'), fields: { x: 1 } }], nextTicket())).rejects.toThrow('is gone')
    expect((await baselineOf(store)).cards).toEqual([closed])
  })

  it('closes a tab against its own card\'s stored tabs, at the Host\'s time', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const otherCard = brandString<CardId>('card-2')
    const only = newComponentRecord({ id: componentId, cardId, order: 0, kind: 'test.note', state: 'a' })
    const neighbour = newComponentRecord({ id: brandString<ComponentId>('component-2'), cardId: otherCard, order: 0, kind: 'test.note', state: 'b' })
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: componentId }) },
      { type: 'card', value: cardOf(canvasId, { id: otherCard, selected: neighbour.id }) },
      { type: 'component', value: only },
      { type: 'component', value: neighbour },
    ], nextTicket())
    const before = Date.now()
    await store.write([{ type: 'close-tab', id: componentId, keepsCard: false }], nextTicket())
    const stored = await baselineOf(store)
    const closed = stored.cards.find(card => card.id === cardId)
    // The card closes as closing it does: its tab and the tab's content stay for reopening.
    expect(closed).toMatchObject({ status: 'closed', selected: componentId })
    expect(closed?.closedAt).toBeGreaterThanOrEqual(before)
    expect(closed?.closedAt).toBeLessThanOrEqual(Date.now())
    expect(stored.components).toEqual([only, neighbour])
  })

  it('refuses the whole batch when another window moves a participant or changes its state', async () => {
    const { store } = await startHost(mkdtempSync(join(tmpdir(), 'oa-canvas-store-')))
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const targetId = brandString<CardId>('target')
    const otherId = brandString<CardId>('other')
    const incoming = { id: componentId, cardId, state: { id: 'X', page: 2 } }
    const kept = { id: brandString<ComponentId>('kept'), cardId: targetId, state: { id: 'X', page: 1 } }
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: incoming.id }) },
      { type: 'card', value: cardOf(canvasId, { id: targetId, selected: kept.id }) },
      { type: 'card', value: cardOf(canvasId, { id: otherId }) },
      { type: 'component', value: newComponentRecord({ ...incoming, order: 0, kind: 'test.note' }) },
      { type: 'component', value: newComponentRecord({ ...kept, order: 0, kind: 'test.note' }) },
    ], nextTicket())
    const merge: CanvasChange[] = [
      { type: 'card-patch', id: targetId, fields: { z: 97 } },
      { type: 'merge-tab', incoming, kept, state: incoming.state },
    ]
    await store.write([{ type: 'component-state', id: kept.id, state: { id: 'Y', page: 1 } }], nextTicket())
    const changed = await baselineOf(store)
    await expect(store.write(merge, nextTicket())).rejects.toMatchObject({ code: OA_CANVAS_WRITE_REFUSED })
    expect(await baselineOf(store)).toEqual(changed)
    await store.write([
      { type: 'component-state', id: kept.id, state: kept.state },
      { type: 'move-tab', id: incoming.id, sourceId: cardId, cardId: otherId, before: null },
    ], nextTicket())
    const moved = await baselineOf(store)
    await expect(store.write(merge, nextTicket())).rejects.toMatchObject({ code: OA_CANVAS_WRITE_REFUSED })
    expect(await baselineOf(store)).toEqual(moved)
  })

  it('merges a card into another in one write that a refused move undoes whole, and keeps it after a restart', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const targetId = brandString<CardId>('card-2')
    const dragged = newComponentRecord({ id: componentId, cardId, order: 0, kind: 'test.note', state: 'a' })
    const kept = newComponentRecord({ id: brandString<ComponentId>('component-2'), cardId: targetId, order: 0, kind: 'test.note', state: 'b' })
    const target = cardOf(canvasId, { id: targetId, x: 400, selected: kept.id })
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: componentId }) },
      { type: 'card', value: target },
      { type: 'component', value: dragged },
      { type: 'component', value: kept },
    ], nextTicket())
    const before = await baselineOf(store)
    const merge: CanvasChange[] = [
      { type: 'move-tab', sourceId: cardId, id: componentId, cardId: targetId, before: null },
      { type: 'card-patch', id: targetId, fields: { selected: componentId, z: 5 } },
    ]
    // A move another window's close made stale refuses the merge; nothing of it is stored.
    await expect(store.write([...merge, { type: 'move-tab', sourceId: cardId, id: brandString<ComponentId>('gone'), cardId: targetId, before: null }], nextTicket()))
      .rejects.toThrow('is gone')
    expect(await baselineOf(store)).toEqual(before)
    await store.write(merge, nextTicket())
    const reopened = await restart(ctx, root)
    const merged = await baselineOf(reopened)
    expect(merged.cards).toEqual([{ ...target, selected: componentId, z: 5 }])
    const strip = merged.components.toSorted((left, right) => left.order - right.order)
    expect(strip).toEqual([kept, { ...dragged, cardId: targetId, order: 1 }])
  })

  it.each(['closed', 'moved', 'present'])('places a new tab when the right neighbour is %s at settlement', async (state) => {
    const { store } = await startHost(mkdtempSync(join(tmpdir(), 'oa-canvas-store-')))
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const other = brandString<CardId>('other')
    const tab = (key: string, order: number) => newComponentRecord({
      id: brandString<ComponentId>(key), cardId, order, kind: 'test.note', state: key,
    })
    const left = tab('left', 0)
    const right = tab('right', 1)
    const created = tab('copy', 2)
    const tail = tab('later', 3)
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: left.id }) },
      { type: 'card', value: cardOf(canvasId, { id: other }) },
      { type: 'component', value: left }, { type: 'component', value: right },
    ], nextTicket())
    const insert: CanvasChange[] = [
      { type: 'component', value: created },
      { type: 'move-tab', id: created.id, sourceId: cardId, cardId, before: right.id },
      { type: 'card-patch', id: cardId, fields: { selected: created.id } },
    ]
    // The other window has appended past the end seen by the creator.
    const concurrent: CanvasChange[] = [{ type: 'component', value: tail }]
    if (state === 'closed') concurrent.push({ type: 'close-tab', id: right.id, keepsCard: false })
    if (state === 'moved') concurrent.push({ type: 'move-tab', id: right.id, sourceId: cardId, cardId: other, before: null })
    await store.write(concurrent, { writer: 'other-window', seq: 1, answeredThrough: 0 })
    const before = await baselineOf(store)
    const invalid: CanvasChange = { type: 'move-tab', id: left.id, sourceId: other, cardId, before: null }
    await expect(store.write([...insert, invalid], nextTicket())).rejects.toThrow('changed cards')
    expect(await baselineOf(store)).toEqual(before)
    await store.write(insert, nextTicket())
    const result = await baselineOf(store)
    const strip = result.components.filter(item => item.cardId === cardId).sort((a, b) => a.order - b.order)
    const expected = state === 'present' ? [left, created, right, tail] : [left, tail, created]
    expect(strip.map(item => item.id)).toEqual(expected.map(item => item.id))
    expect(result.cards.find(item => item.id === cardId)?.selected).toBe(created.id)
    if (state !== 'present') {
      await expect(store.write([{ type: 'move-tab', id: left.id, sourceId: cardId, cardId, before: right.id }], nextTicket()))
        .rejects.toThrow('has no other tab')
    }
  })

  it('rejects a whole renumbering when a second window has taken the final tab of the batch', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { store, ctx } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const other = brandString<CardId>('other')
    const make = (name: string, order: number) => newComponentRecord({
      id: brandString<ComponentId>(name), cardId, order, kind: 'test.note', state: name,
    })
    const tabs = [make('a', 0), make('b', Number.EPSILON), make('c', 4), make('d', 5)] as const
    const [a, b, c, d] = tabs
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: a.id }) },
      { type: 'card', value: cardOf(canvasId, { id: other }) },
      ...tabs.map(value => ({ type: 'component' as const, value })),
    ], nextTicket())
    const reorder: CanvasChange = { type: 'move-tab', sourceId: cardId, cardId, id: c.id, before: b.id }
    await store.write([{ type: 'move-tab', sourceId: cardId, cardId: other, id: d.id, before: null }],
      { writer: 'other-window', seq: 1, answeredThrough: 0 })
    const before = await baselineOf(store)
    await expect(store.write([reorder, { ...reorder, id: d.id }], nextTicket())).rejects.toThrow('changed cards')
    expect(await baselineOf(store)).toEqual(before)
    await store.write([reorder], nextTicket())
    const reopened = await baselineOf(await restart(ctx, root))
    const ordered = reopened.components.filter(item => item.cardId === cardId).sort((left, right) => left.order - right.order)
    expect(ordered.map(item => [item.id, item.order])).toEqual([[a.id, 0], [c.id, 1], [b.id, 2]])
  })

  it('repairs what an interrupted write order left when it opens', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const component = newComponentRecord({ id: componentId, cardId, order: 0, kind: 'test.note', state: null })
    // Stopped after the component: the card is still pending.
    await store.write([{ type: 'card', value: cardOf(canvasId, { status: 'pending' }) }, { type: 'component', value: component }], nextTicket())
    // Stopped after the card only.
    const lonely = brandString<CardId>('card-2')
    await store.write([{ type: 'card', value: cardOf(canvasId, { id: lonely, x: 900, status: 'pending' }) }], nextTicket())
    const reopened = await restart(ctx, root)
    const baseline = await baselineOf(reopened)
    expect(baseline.cards).toEqual([cardOf(canvasId, { selected: componentId })])
    expect(baseline.components).toEqual([component])
  })

  it('sets aside one bad component without losing its card or siblings', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const canvasId = await store.ensureCanvas('Canvas 1', 'blue')
    const good = newComponentRecord({ id: componentId, cardId, order: 0, kind: 'test.note', state: 1 })
    const badId = brandString<ComponentId>('component-bad')
    await store.write([
      { type: 'card', value: cardOf(canvasId, { selected: badId }) },
      { type: 'component', value: good },
      { type: 'component', value: newComponentRecord({ id: badId, cardId, order: 1, kind: 'test.note', state: 2 }) },
    ], nextTicket())
    await ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(ctx), 1)
    const file = findRecordFile(root, badId)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    writeFileSync(file, JSON.stringify(dropRelease(stored)))
    const { store: reopened } = await startHost(root)
    const baseline = await baselineOf(reopened)
    expect(baseline.components).toEqual([good])
    expect(baseline.cards).toEqual([cardOf(canvasId, { selected: componentId })])
  })

  it('finds the default canvas wherever it is in the list', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const first = { id: brandString<CanvasId>('first'), name: 'a', color: 'red', order: 1, status: 'open' as const }
    const moved = { id: brandString<CanvasId>('default'), name: 'b', color: 'red', order: 2, isDefault: true as const, status: 'open' as const }
    await seedCanvases(root, [moved, first])
    const { store } = await startHost(root)
    expect(await store.ensureCanvas('x', 'blue')).toBe('default')
  })

  it('makes a default canvas first in the list over canvases from before it, which stay ordinary', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const older = { id: brandString<CanvasId>('older'), name: 'a', color: 'red', order: 1, status: 'open' as const }
    const deleted = { id: brandString<CanvasId>('deleted'), name: 'c', color: 'red', order: -5, status: 'deleted' as const, deletedAt: 1, deletedIndex: 0 }
    await seedCanvases(root, [older, deleted])
    const { store } = await startHost(root)
    const made = await store.ensureCanvas('Canvas 1', 'blue')
    expect(made).not.toBe('older')
    const canvases = (await baselineOf(store)).canvases
    expect(canvases.find(canvas => canvas.id === made)).toEqual({ id: made, name: 'Canvas 1', color: 'blue', order: 0, isDefault: true, status: 'open' })
    expect(canvases.find(canvas => canvas.id === 'older')).toEqual(older)
  })

  it('keeps a new canvas, its place, its cards and where it was left through a delete, a restart and a restore (C7)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const home = await store.ensureCanvas('Canvas 1', 'blue')
    const other = brandString<CanvasId>('other')
    const view = { camera: { x: 3, y: 4, zoom: 0.5 }, focusCardId: cardId }
    await store.write([{ type: 'create-canvas', id: other, name: 'Canvas 2', color: 'teal' }], nextTicket())
    await store.write([{ type: 'card', value: cardOf(other) }, { type: 'canvas-patch', id: other, fields: { view } }], nextTicket())
    await store.write([{ type: 'move-canvas', id: other, before: home }], nextTicket())
    await store.write([{ type: 'delete-canvas', id: other }], nextTicket())
    await expect(store.write([{ type: 'delete-canvas', id: home }], nextTicket())).rejects.toThrow(/default canvas/)
    const reopened = await restart(ctx, root)
    const deleted = (await baselineOf(reopened)).canvases.find(canvas => canvas.id === other)
    expect(deleted).toMatchObject({ status: 'deleted', deletedIndex: 0, view })
    await reopened.write([{ type: 'restore-canvas', id: other }], nextTicket())
    const baseline = await baselineOf(reopened)
    const restored = baseline.canvases.find(canvas => canvas.id === other)
    const kept = baseline.canvases.find(canvas => canvas.id === home)
    expect(restored).toEqual({ id: other, name: 'Canvas 2', color: 'teal', order: -1, status: 'open', view })
    expect(kept?.order).toBe(0)
    expect(baseline.cards).toEqual([cardOf(other)])
  })

  it('ignores other domains and ends every follow when the store stops', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oa-canvas-store-'))
    const { ctx, store } = await startHost(root)
    const frames: string[] = []
    const reading = (async () => {
      for await (const frame of store.follow(new AbortController().signal)) frames.push(frame.type)
    })()
    await vi.waitFor(() => { expect(frames).toEqual(['baseline']) })
    ctx.emit('domain/changed', { domain: 'other', table: 'cards', key: 'k', operation: 'deleted' })
    contexts.splice(contexts.indexOf(ctx), 1)
    await ctx.fiber.dispose()
    await reading
    expect(frames).toEqual(['baseline'])
  })

  it('refuses calls before the domain is open', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    ctx.provide('typert', { lookups: { configure: () => () => {} }, contexts: { configureHost: () => () => {} }, resources: { register: () => () => {} } } as never)
    const store = new CanvasStore(ctx)
    await expect(store.write([], nextTicket())).rejects.toThrow('canvas: the store is not open')
  })
})

/** Whether a stored document holds the component record with this id, at whatever level the backend wraps it. */
function holdsComponent(value: unknown, id: string): boolean {
  if (value === null || typeof value !== 'object') return false
  if ('id' in value && value.id === id && 'kind' in value) return true
  return Object.values(value).some(inner => holdsComponent(inner, id))
}

function findRecordFile(root: string, id: string): string {
  const file = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => join(entry.parentPath, entry.name))
    .find(path => holdsComponent(JSON.parse(readFileSync(path, 'utf8')), id))
  if (file === undefined) throw new Error(`no stored file for ${id}`)
  return file
}

/** The stored document wraps the record; take `release` off whichever level holds it. */
function dropRelease(document: Record<string, unknown>): Record<string, unknown> {
  if ('release' in document) {
    const { release: _release, ...rest } = document
    return rest
  }
  return Object.fromEntries(Object.entries(document).map(([key, value]) => [
    key, value !== null && typeof value === 'object' && !Array.isArray(value) ? dropRelease(value as Record<string, unknown>) : value,
  ]))
}
