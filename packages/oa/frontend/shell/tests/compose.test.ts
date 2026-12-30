import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyEdits, parseLayoutFeed, parseLayoutView, type Edit, type LayoutFeed } from '@openatelier/contracts-backend'
import { composeLayout, startingView, viewOf } from '../src/compose.ts'
import { editsBetween } from '../src/edits.ts'
import { active, removeBoard, restoreBoard, type Layout } from '../src/layout.ts'
import { DEFAULT_BAR_LAYOUT } from '../src/bar-layout.ts'

const rect = { x: 10, y: 20, w: 440, h: 360 }
const canvas = { type: 'canvas', name: 'Canvas', color: 'purple', extent: { mode: 'free' } } as const
const card = { type: 'card', canvasId: 'b', rect } as const
const tab = { type: 'tab', cardId: 'c', kind: 'oa:chat', hostId: 'host' } as const
const feed: LayoutFeed = parseLayoutFeed({
  revision: 0, hostId: 'host', records: [
    { type: 'layout', id: 'layout', primary: 'a' },
    { ...canvas, id: 'd', order: 3 }, { ...canvas, id: 'a', order: 0 }, { ...canvas, id: 'b', order: 2 },
    { ...card, id: 'c', collapsed: false }, { ...card, id: 'second' },
    { ...tab, id: 'last', order: 3 }, { ...tab, id: 'first', order: 1 },
    { ...tab, id: 'read', order: 2, target: { agentId: 'agent' }, state: { draft: 'old', gone: 1, keep: true } },
    { ...tab, id: 's', cardId: 'second', order: 1 },
  ],
})
const view = {
  selected: 'b', canvases: { b: { camera: { x: 3, y: 4, zoom: 1.5 }, focus: 'c', maximized: 'c', hidden: true } },
  cards: { c: { selected: 'read', z: 18 }, second: { selected: 's', z: 1 } }, reading: { read: { row: 'e/5', offset: -7 } },
}
const start = () => composeLayout(feed, view)
const current = (doc: Layout) => active(doc).canvas.cards.find(item => item.id === 'c')!
function receive(before: Layout, ...edits: Edit[]) {
  const records = applyEdits(feed.records, edits)
  return composeLayout({ ...feed, records }, viewOf(before), before)
}
function split(before: Layout, next: Layout) {
  return editsBetween(feed.records, before, next, 37)
}

test('composition orders every group and keeps all view fields local, including a stored false collapse flag', () => {
  const doc = start()
  assert.deepEqual(doc.boards.map(b => b.canvas.id), ['a', 'b', 'd'])
  assert.deepEqual(current(doc).tabs.map(t => t.id), ['first', 'read', 'last'])
  assert.deepEqual(current(doc).tabs[1], {
    id: 'read', kind: 'oa:chat', hostId: 'host', target: { agentId: 'agent' }, reading: view.reading.read,
    state: { draft: 'old', gone: 1, keep: true },
  })
  assert.equal(current(doc).maximized, true)
  const next = structuredClone(doc)
  const board = active(next)
  board.hidden = false
  board.canvas.camera = { x: 43, y: -70, zoom: 0.6 }
  board.canvas.focus = 'second'
  const c = current(next)
  c.z = 40
  c.maximized = false
  c.tabs[1]!.reading = { row: 'e/11', offset: 3 }
  c.selected = 'first'
  next.selected = 'd'
  assert.deepEqual(split(doc, next), [])
  const own = viewOf(next)
  assert.deepEqual(parseLayoutView(own), own)
  assert.deepEqual(viewOf(composeLayout(feed, own, doc)), own)
  assert.deepEqual(composeLayout(feed, startingView).selected, 'a')
})

test('a pushed rename, move and new card do not move the camera, steal focus or replace unaffected objects', () => {
  const before = start()
  const next = receive(before, { id: 'b', set: { name: 'new', color: 'orange', bars: DEFAULT_BAR_LAYOUT } },
    { id: 'c', set: { rect: { ...rect, x: 300 } } },
    { id: 'n', add: card }, { id: 'nt', add: { ...tab, cardId: 'n', order: 1 } })
  const b = active(next)
  assert.equal(b.canvas.name, 'new')
  assert.equal(b.canvas.color, 'orange')
  assert.deepEqual(b.bars, DEFAULT_BAR_LAYOUT)
  assert.deepEqual(b.canvas.camera, view.canvases.b.camera)
  assert.equal(b.canvas.focus, 'c')
  assert.equal(current(next).x, 300)
  assert.equal(current(next).selected, 'read')
  assert.ok(b.canvas.cards.find(item => item.id === 'n')!.z > 18)
  assert.equal(b.canvas.cards[1], active(before).canvas.cards[1])
  assert.equal(current(next).tabs[1], current(before).tabs[1])
  assert.equal(next.boards[0], before.boards[0])
})

test('when visible tabs disappear, prefer a surviving neighbour to a new unrelated tab', () => {
  const before = start()
  assert.equal(current(receive(before, { id: 'read', drop: true })).selected, 'last')
  assert.equal(current(receive(before, { id: 'last', drop: true }, { id: 'read', drop: true })).selected, 'first')
  const next = receive(before, { id: 'read', drop: true }, { id: 'new', add: { ...tab, order: 1.5 } })
  assert.equal(current(next).selected, 'last')
  assert.deepEqual(viewOf(next).reading, {})
  const closed = receive(before, { id: 'c', set: { closedAt: 12 } })
  assert.equal(active(closed).canvas.focus, undefined)
  assert.equal(viewOf(closed).canvases.b?.maximized, undefined)
  assert.equal(active(closed).canvas.closed[0]?.selected, 'read')
})

test('deletion selects the previous canvas, keeps undo history and does not require a view write', () => {
  const before = composeLayout(feed, { ...view, selected: 'd' })
  const deleted = receive(before, { id: 'd', set: { deletedAt: 23 } })
  assert.equal(deleted.selected, 'b')
  assert.equal(deleted.deleted[0]?.index, 2)
  assert.deepEqual(split(before, removeBoard(before, 'd', 23)), [{ id: 'd', set: { deletedAt: 23 } }])
  const records = applyEdits(feed.records, [{ id: 'd', set: { deletedAt: 23 } }])
  assert.deepEqual(editsBetween(records, deleted, restoreBoard(deleted, 'd')), [{ id: 'd', set: { deletedAt: null } }])
  assert.equal(composeLayout(feed, { ...view, selected: 'missing' }).selected, 'a')
})

test('only changed data fields travel, geometry and extent stay whole, a missing state key is dropped explicitly', () => {
  const before = start()
  const next = structuredClone(before)
  const board = active(next)
  board.canvas.mode = 'fixed'
  const extent = { mode: 'fixed', base: { left: 0, top: 0, right: 700, bottom: 600 } } as const
  board.canvas.extent = extent
  current(next).w = 490
  current(next).tabs[1]!.state = { draft: null, keep: true }
  const edits = split(before, next)
  assert.deepEqual(edits, [
    { id: 'b', set: { extent } }, { id: 'c', set: { rect: { ...rect, w: 490 } } },
    { id: 'read', set: { state: { set: { draft: null }, drop: ['gone'] } } },
  ])
  const concurrent = applyEdits(feed.records, [{ id: 'read', set: { state: { set: { keep: false } } } }])
  const result = composeLayout({ ...feed, records: applyEdits(concurrent, edits) }, view)
  assert.deepEqual(current(result).tabs[1]!.state, { draft: null, keep: false })
})

test('inserting, moving and dropping tabs keep stable identities and leave unrelated orders unchanged', () => {
  const before = start()
  const next = structuredClone(before)
  const tabs = current(next).tabs
  tabs.splice(1, 0, { id: 'new', kind: 'oa:terminal' })
  assert.deepEqual(split(before, next), [
    { id: 'new', add: { type: 'tab', cardId: 'c', order: 1.5, kind: 'oa:terminal', hostId: 'host' } },
  ])
  tabs.splice(1, 1)
  tabs.unshift(tabs.pop()!)
  assert.deepEqual(split(before, next), [{ id: 'last', set: { order: 0 } }])
  tabs.shift()
  assert.deepEqual(split(before, next), [{ id: 'last', drop: true }])
})

test('a batch of insertions into a narrow gap preserves the requested order', () => {
  const before = start()
  const next = structuredClone(before)
  const many = Array.from({ length: 80 }, (_, i) => ({ id: 'new-' + (99 - i), kind: 'oa:grid' as const }))
  current(next).tabs.splice(1, 0, ...many)
  const after = receive(before, ...split(before, next))
  assert.deepEqual(current(after).tabs.map(t => t.id), current(next).tabs.map(t => t.id))
})

test('moving a card with the same object identity and undoing an archive are both explicit edits', () => {
  const before = start()
  const next = structuredClone(before)
  active(next).canvas.cards.shift()
  next.boards[0]!.canvas.cards.push(current(before))
  assert.deepEqual(split(before, next), [{ id: 'c', set: { canvasId: 'a' } }])
  const closed = structuredClone(before)
  const c = active(closed).canvas.cards.shift()!
  active(closed).canvas.closed.push(c)
  assert.deepEqual(split(before, closed), [{ id: 'c', set: { closedAt: 37 } }])
  const gone = removeBoard(before, 'b', 11)
  const records = applyEdits(feed.records, split(before, gone))
  const taken = structuredClone(gone)
  taken.boards[0]!.canvas.cards.push(taken.deleted[0]!.board.canvas.cards.shift()!)
  const moved = editsBetween(records, gone, taken)
  assert.deepEqual(moved, [{ id: 'c', set: { canvasId: 'a', closedAt: null } }])
  const restored = composeLayout({ ...feed, records: applyEdits(records, moved) }, viewOf(taken))
  assert.equal(active(restored).canvas.cards[0]?.id, 'c')
})

test('taking an archived tab explicitly moves just that tab, while a stale move cannot reopen it', () => {
  const before = start()
  const close: Edit = { id: 'c', set: { closedAt: 20 } }
  const records = applyEdits(feed.records, [close])
  const archived = receive(before, close)
  const taken = structuredClone(archived)
  const board = active(taken).canvas
  board.cards[0]!.tabs.push(board.closed[0]!.tabs.splice(1, 1)[0]!)
  const edits = editsBetween(records, archived, taken)
  const result = composeLayout({ ...feed, records: applyEdits(records, edits) }, viewOf(taken))
  const restored = active(result).canvas
  assert.deepEqual(restored.cards[0]!.tabs.map(t => t.id), ['s', 'read'])
  assert.deepEqual(restored.closed[0]!.tabs.map(t => t.id), ['first', 'last'])
  assert.deepEqual(restored.cards[0]!.tabs[1], current(before).tabs[1])
  const stale = applyEdits(records, [{ id: 'read', set: { cardId: 'second' } }])
  assert.deepEqual(stale, records)
})

test('a change on one canvas leaves defaults, other boards and their archived cards alone', () => {
  const initial = start()
  const next = structuredClone(initial)
  next.defaultMode = 'down'
  next.boards[0]!.canvas.color = 'green'
  assert.deepEqual(split(initial, next), [
    { id: 'a', set: { color: 'green' } }, { id: 'layout', set: { defaultMode: 'down' } },
  ])
  const saved = applyEdits(feed.records, split(initial, next))
  const reread = composeLayout({ ...feed, records: saved }, viewOf(next))
  assert.deepEqual(reread, next)
})

test('one window sets the default mode, another the default bars, and clearing either keeps the other', () => {
  const initial = start()
  const mode = split(initial, { ...initial, defaultMode: 'right' })
  const bars = split(initial, { ...initial, defaultBars: DEFAULT_BAR_LAYOUT })
  const records = applyEdits(applyEdits(feed.records, mode), bars)
  const both = composeLayout({ ...feed, records }, viewOf(initial))
  assert.deepEqual([both.defaultMode, both.defaultBars], ['right', DEFAULT_BAR_LAYOUT])
  const cleared = editsBetween(records, both, { ...both, defaultMode: undefined })
  assert.deepEqual(cleared, [{ id: 'layout', set: { defaultMode: null } }])
  const left = composeLayout({ ...feed, records: applyEdits(records, cleared) }, viewOf(both))
  assert.deepEqual([left.defaultMode, left.defaultBars], [undefined, DEFAULT_BAR_LAYOUT])
})

test('only the action that changes mode measures the current stage and writes the complete range', async () => {
  const { changeMode } = await import('../src/design.ts')
  let doc = start()
  const before = doc
  const sizes = [{ width: 947, height: 761 }]
  const host = {
    get: () => doc, set(next: Layout) { doc = next }, area: () => sizes.shift()!,
    get panels(): never { throw new Error('No panel required') },
  }
  await changeMode(host, 'b', 'fixed', async () => true)
  assert.deepEqual(sizes, [])
  const extent = { mode: 'fixed', base: { left: 3, top: 4, right: 950, bottom: 765 } }
  assert.deepEqual(active(doc).canvas.extent, extent)
  const edits = split(before, doc)
  assert.deepEqual(edits, [{ id: 'b', set: { extent } }])
  const other = receive(before, ...edits)
  assert.deepEqual(active(other).canvas.extent, extent)
  assert.equal(active(other).canvas.camera.zoom, 1.5)
  assert.equal(active(doc).canvas.camera.zoom, 1)
  const previous = doc
  await changeMode(host, 'b', 'fixed', async () => true)
  assert.equal(doc, previous)
})
