import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseArguments, rules } from '../src/arguments/index.ts'
import {
  applyEdits, methods, orderBetween, parseLayoutFeed, type Edit, type LayoutData, type LayoutRecord, type LayoutView,
} from '../src/index.ts'

const invalid = { code: 'oa:error.invalid' }
const canvas = { type: 'canvas', name: 'A', color: 'blue', order: 1, extent: { mode: 'free' } } as const
const card = { type: 'card', canvasId: 'a', rect: { x: 0, y: 0, w: 480, h: 360 } } as const
const tab = { type: 'tab', kind: 'oa:chat', hostId: 'host', cardId: 'c', order: 1 } as const
const base: LayoutData = [
  { id: 'root', type: 'layout', primary: 'a' },
  { id: 'a', ...canvas },
  { id: 'c', ...card },
  { id: 't', ...tab, state: { draft: 'one', options: { a: 1 }, count: 1 } },
]
const feed = { hostId: 'host', revision: 0, records: base }
const batch = { pageId: 'page', sequence: 1, baseRevision: 0, edits: [{ id: 't', drop: true }] }
const view: LayoutView = {
  selected: 'a', canvases: { a: { camera: { x: 0, y: 0, zoom: 1 }, hidden: true, focus: 'c', maximized: 'c' } },
  cards: { c: { selected: 't', z: 2 } }, reading: { t: { row: 'one/1', offset: -23 } },
}

function get(records: LayoutData, id: string) {
  return records.find(item => item.id === id)
}

test('duplicate additions do not overwrite a record, duplicate stored IDs invalidate the snapshot', () => {
  assert.equal(applyEdits(base, [{ id: 'c', add: tab }]), base)
  assert.throws(() => parseLayoutFeed({ ...feed, records: [...base, base[1]] }), invalid)
  const added = applyEdits(base, [{ id: 's', add: tab }, { id: 's', add: { ...tab, name: 'later' } }])
  assert.equal(added.length, base.length + 1)
  assert.equal(get(added, 's')?.type, 'tab')
  assert.ok(!Object.hasOwn(get(added, 's')!, 'name'))
})

test('a late edit cannot bring back a dropped tab or its empty card', () => {
  const closed = applyEdits(base, [{ id: 't', drop: true }])
  assert.deepEqual(closed, base.slice(0, 2))
  assert.equal(applyEdits(closed, [
    { id: 't', set: { name: 'late' } }, { id: 'c', set: { collapsed: true } }, { id: 't', drop: true },
  ]), closed)
  const replaced = applyEdits(base, [{ id: 't', drop: true }, { id: 'next', add: tab }])
  assert.deepEqual(get(replaced, 'c'), get(base, 'c'))
  assert.ok(get(replaced, 'next'))
})

test('a tab moved into a closed card stays there until explicit undo, whichever edit arrived first', () => {
  const two = applyEdits(base, [
    { id: 'other', add: card }, { id: 's', add: { ...tab, cardId: 'other' } },
  ])
  const move: Edit = { id: 't', set: { cardId: 'other', order: 2 } }
  const close: Edit = { id: 'other', set: { closedAt: 10 } }
  const closed = applyEdits(two, [close])
  assert.equal(applyEdits(closed, [{ id: 'other', set: { name: 'late' } }]), closed)
  const moved = applyEdits(closed, [move])
  assert.deepEqual(moved, applyEdits(applyEdits(two, [move]), [close]))
  assert.equal(get(moved, 'c'), undefined)
  assert.deepEqual(get(moved, 'other'), { ...card, id: 'other', closedAt: 10 })
  const restored = applyEdits(moved, [{ id: 'other', set: { closedAt: null } }])
  assert.deepEqual(get(restored, 'other'), get(two, 'other'))
  assert.deepEqual(restored.filter(item => item.type === 'tab' && item.cardId === 'other').map(item => item.id), ['t', 's'])
})

test('the primary must stay live and a deleted canvas keeps its cards for undo', () => {
  const other = applyEdits(base, [{ id: 'b', add: { ...canvas, order: 2 } }])
  const remove: Edit = { id: 'a', set: { deletedAt: 1 } }
  assert.throws(() => applyEdits(other, [remove]), invalid)
  const deleted = applyEdits(other, [remove, { id: 'root', set: { primary: 'b' } }])
  assert.equal(applyEdits(deleted, [{ id: 'a', set: { name: 'late' } }]), deleted)
  const restored = applyEdits(deleted, [{ id: 'a', set: { deletedAt: null } }])
  assert.deepEqual(get(restored, 'a'), base[1])
  assert.deepEqual(get(restored, 'c'), base[2])
})

test('first-level state keys merge independently, null survives JSON and a removed key stays absent', () => {
  const edits: Edit[] = [
    { id: 't', set: { state: { set: { draft: 'two', options: { b: 2 } } } } },
    { id: 't', set: { state: { drop: ['count'], set: { other: null } } } },
    { id: 't', set: { state: { set: { draft: 'three' } } } },
  ]
  const [request] = parseArguments(methods.editLayout, JSON.parse(JSON.stringify([{ ...batch, edits }])))
  const changed = applyEdits(base, request.edits)
  assert.deepEqual(get(changed, 't'), { id: 't', ...tab, state: { draft: 'three', options: { b: 2 }, other: null } })
  const empty = applyEdits(changed, [{ id: 't', set: { state: { drop: ['draft', 'options', 'other'] } } }])
  assert.deepEqual(get(empty, 't'), { id: 't', ...tab })
  assert.deepEqual(get(base, 't'), { id: 't', ...tab, state: { draft: 'one', options: { a: 1 }, count: 1 } })
})

function ordered(records: LayoutData, type: 'canvas' | 'tab') {
  return records.filter((item): item is Extract<LayoutRecord, { order: number }> => item.type === type)
    .sort((a, b) => a.order - b.order).map(item => [item.id, item.order])
}

test('concurrent inserts have a stable tie break and adjacent floats leave room for another insert', () => {
  assert.equal(orderBetween(1, 2), 1.5)
  const edits: Edit[] = [{ id: 'z', add: tab }, { id: 'b', add: tab }]
  for (const batch of [edits, edits.toReversed()]) {
    const tied = applyEdits(base, batch)
    assert.deepEqual(ordered(tied, 'tab'), [['b', 0], ['t', 1], ['z', 2]])
    assert.equal(get(tied, 'a'), get(base, 'a'))
  }
  const tight = applyEdits(base, [{ id: 'b', add: { ...canvas, order: 1 + Number.EPSILON } }])
  assert.deepEqual(ordered(tight, 'canvas'), [['a', 0], ['b', 1]])
  const more = applyEdits(tight, [{ id: 'm', add: { ...canvas, order: orderBetween(0, 1) } }])
  assert.deepEqual(ordered(more, 'canvas'), [['a', 0], ['m', 0.5], ['b', 1]])
})

test('a rejected batch leaves the previous snapshot intact and cannot orphan tabs', () => {
  const original = structuredClone(base)
  for (const edit of [
    { id: 'c', drop: true }, { id: 't', set: { cardId: 'a' } }, { id: 't', set: { cardId: '' } },
    { id: 'c', set: { hostId: 'bad' } }, { id: 't', set: { hostId: null } },
    { id: 'a', set: { pinned: null } },
  ] satisfies Edit[]) {
    assert.throws(() => applyEdits(base, [{ id: 'a', set: { name: 'changed' } }, edit]), invalid)
    assert.deepEqual(base, original)
  }
  assert.throws(() => parseLayoutFeed({ ...feed, records: base.slice(0, 3) }), invalid)
})

test('the layout feed excludes all view fields and the last view accepts only a read or a complete write', () => {
  assert.deepEqual(parseLayoutFeed(feed), feed)
  assert.deepEqual(parseArguments(methods.readLayout, []), [])
  assert.deepEqual(parseArguments(methods.lastView, []), [])
  assert.deepEqual(parseArguments(methods.lastView, [view]), [view])
  assert.equal(rules[methods.lastView].output(null), null)
  assert.deepEqual(rules[methods.lastView].output(view), view)
  assert.deepEqual(rules[methods.editLayout].output({ revision: 1 }), { revision: 1 })
  assert.throws(() => rules[methods.editLayout].output({ revision: -1 }), invalid)
  assert.throws(() => parseArguments(methods.lastView, [{ ...view, records: base }]), invalid)
  assert.throws(() => parseLayoutFeed({ ...feed, view }), invalid)
  for (const key of ['selected', 'camera', 'focus', 'hidden', 'maximized', 'z', 'reading', 'scroll', 'projectDir', 'muted']) {
    assert.throws(() => parseArguments(methods.editLayout, [{ ...batch, edits: [{ id: 't', set: { [key]: 1 } }] }]), invalid)
  }
})

test('invalid batches, partial geometry and ambiguous state changes fail before dispatch', () => {
  for (const change of [
    { baseRevision: undefined }, { baseRevision: -1 }, { baseRevision: 0.5 }, { baseRevision: 2 ** 53 },
    { sequence: 0 }, { sequence: 1.5 }, { pageId: '' }, { edits: [] }, { revision: 1 },
  ]) assert.throws(() => parseArguments(methods.editLayout, [{ ...batch, ...change }]), invalid)
  for (const change of [
    { add: { ...tab, hostId: undefined } }, { add: { ...tab, target: { agentId: 'a', instanceId: 'old' } } },
    { set: { rect: { x: 10 } } }, { set: { extent: { mode: 'fixed' } } }, { drop: true, add: tab },
    { set: { state: { set: { key: null }, drop: ['key'] } } }, { set: { order: Infinity } }, { set: {} },
  ]) assert.throws(() => parseArguments(methods.editLayout, [{ ...batch, edits: [{ id: 't', ...change }] }]), invalid)
  const grid = { type: 'tab', cardId: 'c', kind: 'oa:grid', order: 2 }
  const args = [{ ...batch, edits: [{ id: 'g', add: grid }] }]
  assert.deepEqual(parseArguments(methods.editLayout, args), args)
})

test('a tab names an official or a user component and keeps only plain JSON', () => {
  const accepts = (fields: object) => parseLayoutFeed({ ...feed, records: [...base.slice(0, 3), { id: 't', ...tab, ...fields }] })
  for (const kind of ['oa:sample', 'oa:user.notes.editor']) assert.doesNotThrow(() => accepts({ kind }))
  for (const kind of ['legacy', 'oa:core.private', 'oa:']) assert.throws(() => accepts({ kind }), invalid)
  assert.doesNotThrow(() => accepts({ state: { data: [1, false, null, { text: 'ok' }] } }))
  let deep: unknown = 0
  for (let i = 0; i < 20_000; i++) deep = [deep]
  for (const value of [NaN, Infinity, new Date(), [undefined], { nested: () => true }, deep]) {
    assert.throws(() => accepts({ state: { value } }), invalid)
  }
  for (const state of ['text', 1, null, []]) assert.throws(() => accepts({ state }), invalid)
})

test('the latest change wins within a field and leaves independent fields intact', () => {
  const moved = { x: 31, y: 47, w: 501, h: 364 }
  const renamed = applyEdits(base, [{ id: 'c', set: { name: 'one', collapsed: true } }])
  const next = applyEdits(renamed, [{ id: 'c', set: { name: 'two', rect: moved } }])
  assert.deepEqual(get(next, 'c'), { ...card, id: 'c', name: 'two', rect: moved, collapsed: true })
  assert.equal(applyEdits(next, [{ id: 'c', set: { rect: { ...moved } } }]), next)
})

test('an oversized edit fails before dispatch, including multi-byte state values', () => {
  const edits = [{ id: 't', set: { state: { set: { text: '海'.repeat(2_500_000) } } } }]
  assert.throws(() => parseArguments(methods.editLayout, [{ ...batch, edits }]), { code: 'oa:error.overflow' })
})

test('a missing destination skips just the move, preserving the original order and unrelated edits', () => {
  const changed = applyEdits(base, [
    { id: 't', set: { cardId: 'gone', order: 4, state: { set: { draft: 'typed' } } } },
    { id: 'c', set: { name: 'renamed' } },
  ])
  assert.deepEqual(get(changed, 'c'), { id: 'c', ...card, name: 'renamed' })
  assert.deepEqual(get(changed, 't'), { id: 't', ...tab, state: { draft: 'typed', options: { a: 1 }, count: 1 } })
})

test('a missing destination skips just the new tab, even when replaying an acknowledged batch', () => {
  const edits: Edit[] = [
    { id: 's', add: { ...tab, cardId: 'dest' } },
    { id: 't', set: { state: { set: { draft: 'kept' } } } },
  ]
  const pending = applyEdits(base, edits)
  assert.equal(get(pending, 's'), undefined)
  assert.deepEqual(get(pending, 't'), { ...tab, id: 't', state: { draft: 'kept', options: { a: 1 }, count: 1 } })
  const before = applyEdits(base, [{ id: 'd', add: { ...tab, cardId: 'dest' } }, { id: 'dest', add: card }])
  const committed = applyEdits(before, edits)
  const newer = applyEdits(committed, [{ id: 'd', drop: true }, { id: 's', drop: true }])
  assert.equal(get(newer, 'dest'), undefined)
  assert.equal(applyEdits(newer, edits), newer)
})

test('even an empty secondary canvas must be marked deleted, never dropped', () => {
  const other = applyEdits(base, [{ id: 'empty', add: { ...canvas, order: 2 } }])
  assert.throws(() => applyEdits(other, [{ id: 'empty', drop: true }]), invalid)
})

test('a late move out of a closed card preserves both tabs, including unrelated draft changes', () => {
  const closed = applyEdits(base, [
    { id: 'second', add: { ...tab, order: 2 } },
    { id: 'other', add: card }, { id: 's', add: { ...tab, cardId: 'other' } },
    { id: 'c', set: { closedAt: 12 } },
  ])
  const move: Edit = { id: 't', set: { cardId: 'other', order: 5, state: { set: { draft: 'late' } } } }
  const changed = applyEdits(closed, [move])
  assert.deepEqual(get(changed, 't'), { ...tab, id: 't', state: { draft: 'late', count: 1, options: { a: 1 } } })
  const undo: Edit = { id: 'c', set: { closedAt: null } }
  const restored = applyEdits(changed, [undo])
  assert.deepEqual(restored.filter(r => r.type === 'tab' && r.cardId === 'c').map(r => r.id), ['t', 'second'])
  assert.deepEqual(get(applyEdits(closed, [undo, move]), 't'), {
    ...tab, id: 't', cardId: 'other', order: 5, state: { draft: 'late', count: 1, options: { a: 1 } },
  })
})

test('a deleted canvas keeps its cards and tabs until an explicit recovery', () => {
  const deleted = applyEdits(base, [
    { id: 'b', add: { ...canvas, order: 2 } }, { id: 'root', set: { primary: 'b' } },
    { id: 'other', add: { ...card, canvasId: 'b' } }, { id: 's', add: { ...tab, cardId: 'other' } },
    { id: 'a', set: { deletedAt: 11 } },
  ])
  const move: Edit = { id: 'c', set: { canvasId: 'b', name: 'kept' } }
  const late = applyEdits(deleted, [move, { id: 't', set: { cardId: 'other', order: 5 } }])
  assert.deepEqual(get(late, 'c'), { ...card, id: 'c', name: 'kept' })
  assert.deepEqual(get(late, 't'), get(base, 't'))
  const take = applyEdits(late, [{ id: 'c', set: { canvasId: 'b', closedAt: null } }])
  const restore = applyEdits(late, [{ id: 'a', set: { deletedAt: null } }, move])
  for (const result of [take, restore]) {
    assert.deepEqual(get(result, 'c'), { ...card, id: 'c', canvasId: 'b', name: 'kept' })
  }
})

test('阅读按页签记行、段里的字和有符号偏移，旧像素、非有限偏移和无效行均不接受', () => {
  const reading = { t: { row: 'epoch/1', offset: -3.25 } }
  const current = { selected: 'a', canvases: {}, cards: {}, reading }
  assert.deepEqual(parseArguments(methods.lastView, [current]), [current])
  const inWords = { ...current, reading: { t: { ...reading.t, words: { block: 3, char: 120 } } } }
  assert.deepEqual(parseArguments(methods.lastView, [inWords]), [inWords])
  for (const words of [{ block: 1 }, { block: -1, char: 0 }, { block: 0, char: 1.5 }, { block: 0, char: 0, text: 'x' }]) {
    assert.throws(() => parseArguments(methods.lastView, [{ ...current, reading: { t: { ...reading.t, words } } }]), invalid)
  }
  for (const value of [2, { row: '', offset: 20 }, { row: 'e/1', offset: Infinity }, { ...reading.t, path: 'x' }]) {
    assert.throws(() => parseArguments(methods.lastView, [{ ...current, reading: { t: value } }]), invalid)
  }
  assert.throws(() => parseArguments(methods.lastView, [{ selected: 'a', canvases: {}, cards: {}, scroll: { t: 23 } }]), invalid)
  assert.throws(() => parseArguments(methods.editLayout, [{ ...batch, edits: [{ id: 't', set: { reading: reading.t } }] }]), invalid)
})
