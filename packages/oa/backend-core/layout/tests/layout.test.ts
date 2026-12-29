import assert from 'node:assert/strict'
import {
  chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openLayout } from '../src/index.ts'

function fixture(t: TestContext) {
  const base = realpathSync(mkdtempSync('/tmp/oa-layout-'))
  t.after(() => rmSync(base, { force: true, recursive: true }))
  const root = join(base, 'private')
  mkdirSync(root, { mode: 0o700 })
  const store = openLayout(root)
  const first = { ...store.load(), layout: JSON.stringify({ draft: 'oa:chat 画布' }) }
  return { root, base, store, first }
}

test('optimistic revisions are shared across windows and survive reopening', (t) => {
  const { store, first, root } = fixture(t)
  const other = openLayout(root)
  assert.deepEqual(other.load(), { revision: 0, layout: null })
  const saved = store.save(first)
  assert.deepEqual(saved, { ...first, revision: 1 })
  assert.deepEqual(other.load(), saved)
  assert.throws(() => other.save(first), { code: 'oa:error.conflict' })
  const second = other.save({ ...first, revision: 1, layout: '{"cards":[]}' })
  assert.deepEqual(store.load(), second)
  assert.deepEqual(openLayout(root).load(), second)
  assert.equal(second.revision, 2)
  const files = readdirSync(join(root, 'layout'))
  assert.equal(files.length, 1)
  assert.equal(statSync(join(root, 'layout', files[0]!)).mode & 0o777, 0o600)
})

test('different workspaces share exactly one document and cannot overwrite a newer revision', (t) => {
  const { store, first, root } = fixture(t)
  const saved = store.save(first)
  const another = openLayout(root)
  assert.deepEqual(another.load(), saved)
  assert.throws(() => another.save(first), { code: 'oa:error.conflict' })
  assert.deepEqual(store.load(), saved)
  assert.deepEqual(readdirSync(root), ['layout'])
  assert.deepEqual(readdirSync(join(root, 'layout')), ['layout.json'])
})

test('a corrupt or missing document is never reset by a write', (t) => {
  const { store, first, root } = fixture(t)
  store.save(first)
  const file = join(root, 'layout', 'layout.json')
  const original = readFileSync(file, 'utf8')
  for (const body of ['{', 'null', '{}', original.replace('画布', '坏')]) {
    writeFileSync(file, body)
    assert.throws(store.load)
    assert.throws(() => store.save({ ...first, revision: 1 }))
    assert.equal(readFileSync(file, 'utf8'), body)
  }
  unlinkSync(file)
  assert.throws(() => store.save(first), { code: 'oa:error.conflict' })
})

test('refuse redirected files, exposed permissions or a replaced private directory', (t) => {
  const { store, first, root, base } = fixture(t)
  store.save(first)
  const file = join(root, 'layout', 'layout.json')
  const target = join(base, 'other')
  renameSync(file, target)
  for (const redirect of [symlinkSync, linkSync]) {
    redirect(target, file)
    assert.throws(store.load, { code: 'oa:error.forbidden' })
    assert.throws(() => store.save(first), { code: 'oa:error.forbidden' })
    unlinkSync(file)
  }
  renameSync(target, file)
  chmodSync(file, 0o644)
  assert.throws(store.load, { code: 'oa:error.forbidden' })
  renameSync(root, target)
  mkdirSync(root, { mode: 0o700 })
  assert.throws(store.load, { code: 'oa:error.forbidden' })
  assert.deepEqual(readdirSync(root), [])
})

test('open tabs include hidden boards, exclude undo history and change only after durable writes', (t) => {
  const { root } = fixture(t)
  const store = openLayout(root)
  const source = store.openTabs()
  assert.equal(source.getSnapshot(), null)
  store.load()
  assert.deepEqual(source.getSnapshot(), { revision: 0, tabs: [] })
  const revisions: number[] = []
  const stop = source.subscribe(() => revisions.push(source.getSnapshot()!.revision), assert.fail)
  const card = (...ids: string[]) => ({
    id: 'card-' + ids[0], selected: ids[0], tabs: ids.map(id => ({ id, kind: 'oa:sample', state: { id } })),
  })
  const second = { hidden: true, canvas: { id: 'second', cards: [card('d', 'e')], closed: [card('closed')] } }
  const a = { hidden: false, canvas: { id: 'first', cards: [card('a', 'b'), card('c')], closed: [] } }
  const removed = { hidden: false, canvas: { id: 'removed', cards: [card('removed-tab')], closed: [] } }
  const doc = {
    version: 1, primary: 'first', selected: 'first', muted: false, boards: [a, second], deleted: [{ board: removed, time: 1, index: 0 }],
  }
  function save(revision: number, ...ids: string[]) {
    store.save({ revision, layout: JSON.stringify(doc) })
    assert.deepEqual(source.getSnapshot(), { revision: revision + 1, tabs: card(...ids).tabs })
  }
  save(0, 'a', 'b', 'c', 'd', 'e')
  a.canvas.cards[0] = card('b')
  save(1, 'b', 'c', 'd', 'e')
  a.canvas.cards.pop()
  save(2, 'b', 'd', 'e')
  doc.boards.pop()
  assert.throws(() => save(2), { code: 'oa:error.conflict' })
  assert.deepEqual(source.getSnapshot(), { revision: 3, tabs: card('b', 'd', 'e').tabs })
  save(3, 'b')
  stop()
  save(4, 'b')
  assert.deepEqual(revisions, [1, 2, 3, 4])
  const reopened = openLayout(root)
  reopened.load()
  assert.deepEqual(reopened.openTabs().getSnapshot(), { revision: 5, tabs: card('b').tabs })
  writeFileSync(join(root, 'layout', 'layout.json'), '{')
  const broken = openLayout(root)
  assert.throws(broken.load)
  assert.equal(broken.openTabs().getSnapshot(), null)
  assert.throws(reopened.load)
  assert.equal(reopened.openTabs().getSnapshot(), null)
})

test('invalid board, card and tab identities never authorize an empty or partial tab list', (t) => {
  const { store, root } = fixture(t)
  const tab = { id: 'tab', kind: 'oa:sample' }
  const card = { id: 'card', selected: 'tab', tabs: [tab] }
  const canvas = { id: 'board', cards: [card], closed: [] }
  const board = { hidden: false, canvas }
  const doc = { version: 1, selected: 'board', primary: 'board', boards: [board], deleted: [], muted: false }
  const source = store.openTabs()
  let revision = 0
  for (const invalid of [
    { boards: [] }, { selected: 'absent' }, { primary: 'absent' }, { boards: [board, board] },
    { deleted: [{ index: 0, time: 1, board }] },
    ...[{ id: 1 }, { focus: 'missing' }, { closed: [card] }, { cards: [{ ...card, selected: 'missing' }] },
      ...[{ id: 2 }, { id: 'card' }, { kind: 'sample' }].map(change => ({
        cards: [{ ...card, tabs: [{ ...tab, ...change }], selected: change.id ?? 'tab' }],
      })),
    ].map(change => ({ boards: [{ ...board, canvas: { ...canvas, ...change } }] })),
  ]) {
    store.save({ revision: revision++, layout: JSON.stringify(doc) })
    assert.deepEqual(source.getSnapshot(), { revision, tabs: [tab] })
    store.save({ revision: revision++, layout: JSON.stringify({ ...doc, ...invalid }) })
    assert.equal(source.getSnapshot(), null)
    const next = openLayout(root)
    assert.equal(next.load().revision, revision)
    assert.equal(next.openTabs().getSnapshot(), null)
  }
})

test('a failed listener cannot undo a committed write or suppress the next listener', (t) => {
  const { store, root } = fixture(t)
  const source = store.openTabs()
  const log = t.mock.method(console, 'error', () => {})
  const versions: number[] = []
  source.subscribe(() => { throw new Error('private content') }, assert.fail)
  source.subscribe(() => versions.push(source.getSnapshot()!.revision), assert.fail)
  const input = { revision: 0, layout: documentWithState('null') }
  assert.deepEqual(store.save(input), { ...input, revision: 1 })
  assert.deepEqual(versions, [1])
  assert.equal(log.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0]!.arguments), /private content/)
  assert.deepEqual(openLayout(root).load(), { ...input, revision: 1 })
})

function documentWithState(state: string) {
  const tab = { id: 't', kind: 'oa:sample', state: 'STATE' }
  const card = { id: 'c', selected: tab.id, tabs: [tab] }
  const board = { hidden: false, canvas: { id: 'b', cards: [card], closed: [] } }
  return JSON.stringify({ version: 1, primary: 'b', selected: 'b', boards: [board], deleted: [], muted: false }).replace('"STATE"', state)
}

test('unreadable state does not break saving or reopening a document', (t) => {
  const { root, store } = fixture(t)
  let revision = 0
  for (const state of ['1e400', '['.repeat(20_000) + '0' + ']'.repeat(20_000)]) {
    const layout = documentWithState(state)
    const saved = store.save({ revision, layout })
    assert.equal(saved.revision, ++revision)
    assert.equal(store.openTabs().getSnapshot(), null)
    const reopened = openLayout(root)
    assert.deepEqual(reopened.load(), saved)
    assert.equal(reopened.openTabs().getSnapshot(), null)
  }
})

test('readers share an immutable tab snapshot including nested plugin state', (t) => {
  const { store } = fixture(t)
  const source = store.openTabs()
  const count = t.mock.fn()
  source.subscribe(count, assert.fail)
  const saved = store.save({ revision: 0, layout: documentWithState('{"items":[{"busy":false}]}') })
  const current = source.getSnapshot()!
  const tab = current.tabs[0]!
  const state = tab.state as { items: { busy: boolean }[] }
  for (const item of [current, current.tabs, tab, state, state.items, state.items[0]]) assert.equal(Object.isFrozen(item), true)
  assert.throws(() => { state.items[0]!.busy = true }, TypeError)
  assert.equal(source.getSnapshot(), current)
  assert.deepEqual(current.tabs[0]!.state, { items: [{ busy: false }] })
  assert.deepEqual(store.load(), saved)
  assert.equal(count.mock.callCount(), 1)
})

test('a save that discovers disk corruption invalidates the previous tab list', (t) => {
  const { store, root } = fixture(t)
  const layout = documentWithState('null')
  store.save({ revision: 0, layout })
  assert.equal(store.openTabs().getSnapshot()!.revision, 1)
  writeFileSync(join(root, 'layout', 'layout.json'), '{')
  assert.throws(() => store.save({ revision: 1, layout }))
  assert.equal(store.openTabs().getSnapshot(), null)
})
