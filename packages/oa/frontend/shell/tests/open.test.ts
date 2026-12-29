import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openTabs, type TabRecord } from '@openatelier/contracts-backend'
import { reopen } from '@openatelier/frontend-canvas'
import { active, freshBoard, parseLayout, removeBoard, restoreBoard, type Layout } from '../src/layout.ts'
import { closeTabs } from '../src/index.ts'
import { openTab } from '../src/open.ts'

const size = { width: 1024, height: 768 }
const sample: TabRecord = { kind: 'oa:sample', id: 'task', state: { args: [1, false, null] } }
function card(id: string, ...tabs: TabRecord[]) {
  return { id, tabs, selected: tabs[0]!.id, x: 0, y: 0, w: 440, h: 360, z: 1 }
}
function reload(doc: Layout) {
  return parseLayout({ revision: 1, layout: JSON.stringify(doc) })
}
function fixture() {
  const doc = parseLayout({ revision: 0, layout: null })
  active(doc).canvas.cards.push(card('dest', { id: 'anchor', kind: 'oa:grid' }, { id: 'last', kind: 'oa:grid' }))
  return doc
}

for (const source of ['closed', 'deleted', 'deleted-closed']) {
  for (const keep of [false, true]) {
    test(`move one tab out of ${source}, with ${keep ? 'a neighbour' : 'no remaining tab'}`, () => {
      let doc = fixture()
      const board = freshBoard(doc.boards)
      doc.boards.push(board)
      const old = card('old', sample)
      if (keep) old.tabs.push({ id: 'other', kind: 'oa:grid' })
      if (source === 'deleted') {
        board.canvas.cards.push(old)
        board.canvas.focus = old.id
      } else board.canvas.closed.push(old)
      if (source !== 'closed') doc = removeBoard(doc, board.canvas.id)
      const saved = reload(doc)
      const result = openTab(saved, { ...sample, state: 'ignored', beside: 'anchor' }, size)
      assert.deepEqual(saved, doc)
      const next = reload(result.layout)
      assert.deepEqual(openTabs(next).map(tab => tab.id), ['anchor', 'task', 'last'])
      assert.equal(active(next).canvas.cards[0]!.selected, sample.id)
      assert.deepEqual(openTabs(next)[1], sample)
      assert.equal(result.id, sample.id)
      assert.equal(next.deleted.length, keep && source !== 'closed' ? 1 : 0)
      const restored = restoreBoard(next, board.canvas.id)
      const original = restored.boards.find(item => item.canvas.id === board.canvas.id)
      if (original) original.canvas = reopen(original.canvas)
      const read = reload(restored)
      assert.deepEqual(openTabs(read).map(tab => tab.id), keep ? ['anchor', 'task', 'last', 'other'] : ['anchor', 'task', 'last'])
      assert.equal(original?.canvas.cards[0]?.selected, keep ? 'other' : undefined)
    })
  }
}

test('a live id wins over the new location and state, even on another board', () => {
  const doc = fixture()
  const board = freshBoard(doc.boards)
  doc.boards.push(board)
  board.canvas.cards.push(card('existing', { id: 'start', kind: 'oa:grid' }, sample))
  const next = reload(openTab(doc, { ...sample, state: null, beside: 'anchor' }, size).layout)
  assert.equal(next.selected, board.canvas.id)
  assert.equal(active(next).canvas.cards[0]?.selected, sample.id)
  assert.deepEqual(openTabs(next).filter(item => item.id === sample.id), [sample])
})

test('a grid activation delivered twice cannot create two copies of its tab id', () => {
  const start = fixture()
  const request = { kind: sample.kind, state: sample.state }
  const first = openTab(start, request, size, 'anchor')
  const again = openTab(first.layout, { ...request, state: 'ignored' }, size, 'anchor')
  assert.equal(again.id, 'anchor')
  assert.deepEqual(openTabs(reload(again.layout)), [{ ...sample, id: 'anchor' }, { id: 'last', kind: 'oa:grid' }])
})

function withHistory() {
  const doc = fixture()
  active(doc).canvas.closed.push(card('closed', { ...sample, id: 'closed-tab' }))
  const board = freshBoard(doc.boards)
  board.canvas.cards.push(card('deleted-card', { ...sample, id: 'deleted-tab' }))
  board.canvas.closed.push(card('deleted-closed', { ...sample, id: 'deleted-closed-tab' }))
  doc.boards.push(board)
  return removeBoard(doc, board.canvas.id)
}

for (const owner of ['board', 'dest', 'closed', 'deleted-card', 'deleted-board', 'deleted-closed']) {
  test(`a tab cannot take the id of ${owner} and the original layout stays readable`, () => {
    const doc = withHistory()
    const saved = structuredClone(doc)
    const id = owner === 'board' ? doc.primary : owner === 'deleted-board' ? doc.deleted[0]!.board.canvas.id : owner
    assert.throws(() => openTab(doc, { ...sample, id, beside: 'anchor' }, size), { code: 'oa:error.invalid' })
    assert.deepEqual(doc, saved)
    assert.deepEqual(reload(doc), saved)
  })
}

for (const id of ['anchor', 'closed-tab', 'deleted-tab', 'deleted-closed-tab']) {
  test(`reject a different kind before revealing or extracting ${id}`, () => {
    const doc = withHistory()
    const saved = structuredClone(doc)
    const kind = id === 'anchor' ? sample.kind : 'oa:other'
    assert.throws(() => openTab(doc, { kind, id, beside: 'last' }, size), { code: 'oa:error.forbidden' })
    assert.deepEqual(doc, saved)
    assert.deepEqual(reload(doc), saved)
  })
}

test('duplicate tab ids across live and deleted canvases are invalid', () => {
  const doc = withHistory()
  const card = doc.deleted[0]!.board.canvas.cards[0]!
  card.selected = card.tabs[0]!.id = 'anchor'
  assert.throws(() => reload(doc), { code: 'oa:error.invalid' })
})

function bytes(layout: Layout) {
  return Buffer.byteLength(JSON.stringify(JSON.stringify(layout)))
}

for (const prefix of ['ASCII', '中文"\\\n']) {
  test(`measure the escaped document up to the last byte: ${JSON.stringify(prefix)}`, () => {
    const doc = fixture()
    const add = (state: string) => openTab(doc, { ...sample, state, beside: 'anchor' }, size).layout
    const limit = 7 * 1024 * 1024
    const exact = prefix + 'x'.repeat(limit - bytes(add(prefix)))
    assert.equal(bytes(add(exact)), limit)
    assert.throws(() => add(exact + 'x'), { code: 'oa:error.overflow' })
    assert.deepEqual(openTabs(doc).map(item => item.id), ['anchor', 'last'])
    assert.equal(openTabs(reload(add('small')))[1]!.state, 'small')
  })
}

test('state on other boards counts against a new tab, without blocking subsequent smaller changes', () => {
  const doc = fixture()
  const second = freshBoard(doc.boards)
  doc.boards.push(second)
  const state = 'a'.repeat(4 * 1024 * 1024)
  second.canvas.cards.push(card('other', { ...sample, id: 'large', state }))
  const add = (state: string) => openTab(doc, { ...sample, state, beside: 'anchor' }, size).layout
  assert.throws(() => add(state), { code: 'oa:error.overflow' })
  assert.deepEqual(openTabs(reload(add('ok'))).map(tab => tab.id), ['anchor', 'task', 'last', 'large'])
})

test('model close spans boards, selects a neighbour and archives only the last tab of a card', () => {
  const doc = withHistory()
  const other = freshBoard(doc.boards)
  doc.boards.push(other)
  other.canvas.cards.push(card('next', { ...sample, id: 'keep' }), card('retiring', sample))
  other.canvas.focus = 'retiring'
  const saved = structuredClone(doc)
  const stale = new Set(['missing', 'closed-tab', 'deleted-tab'])
  assert.equal(closeTabs(doc, stale), doc)
  const ids = new Set(['anchor', 'task', ...stale])
  const result = reload(closeTabs(doc, ids))
  assert.equal(result.selected, doc.selected)
  assert.deepEqual(openTabs(result).map(tab => tab.id), ['last', 'keep'])
  assert.equal(active(result).canvas.cards[0]!.selected, 'last')
  assert.deepEqual(active(result).canvas.closed, active(doc).canvas.closed)
  assert.equal(result.boards[1]!.canvas.focus, 'next')
  assert.deepEqual(result.boards[1]!.canvas.closed, [other.canvas.cards[1]])
  assert.deepEqual(result.deleted, doc.deleted)
  assert.equal(closeTabs(result, ids), result)
  assert.deepEqual(doc, saved)
})

test('closing several tabs on one card uses the latest selection and ignores repeated IDs', () => {
  const doc = fixture()
  const first = active(doc).canvas.cards[0]!
  first.tabs.push(sample)
  const remaining = closeTabs(doc, new Set(['anchor', 'last']))
  assert.deepEqual(openTabs(remaining), [sample])
  assert.equal(active(remaining).canvas.cards[0]!.selected, sample.id)
  const closed = closeTabs(doc, new Set(['anchor', 'last', sample.id]))
  assert.deepEqual(active(closed).canvas.cards, [])
  assert.deepEqual(active(closed).canvas.closed.map(item => item.tabs), [[sample]])
  assert.equal(closeTabs(closed, new Set([sample.id])), closed)
})
