import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openDataRoot } from '@openatelier/backend-core-configuration/root'
import { methods, type Edit, type LayoutView } from '@openatelier/contracts-backend'
import { openCanvas } from '../src/index.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-canvas-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  process.env.OA_DATA_ROOT = root
  openDataRoot()
  const open = () => openCanvas(root, 'host')
  const store = open()
  const tabs = store.openTabs()
  assert.equal(tabs.getSnapshot(), null)
  const read = store.backend[methods.readLayout]
  const edit = (pageId: string, sequence: number, ...edits: Edit[]) =>
    store.backend[methods.editLayout]({ pageId, sequence, baseRevision: 0, edits })
  const file = join(root, 'layout', 'canvas.json')
  const view = join(root, 'layout', 'last-view.json')
  const lastView = store.backend[methods.lastView]
  return { root, file, view, lastView, read, edit, open, tabs }
}

const rect = { x: 0, y: 4, w: 400, h: 300 }
const card = (canvasId: string): Edit => ({ id: 'c', add: { type: 'card', canvasId, rect } })
const tab: Edit = { id: 't', add: { type: 'tab', kind: 'oa:terminal', hostId: 'host', cardId: 'c', order: 1 } }

test('two windows start on the same persisted canvas, edit independent fields and retry after a restart', async (t) => {
  const { read, edit, open, tabs } = fixture(t)
  const left = read()
  const right = read()
  const first = left.getSnapshot()
  assert.equal(first.hostId, 'host')
  assert.equal(first.revision, 0)
  assert.deepEqual(first, right.getSnapshot())
  assert.deepEqual(first, open().backend[methods.readLayout]().getSnapshot())
  assert.equal(first.records.length, 2)
  const canvas = first.records.find(row => row.type === 'canvas')!
  assert.equal(canvas.name, '画布 1')
  const events: number[] = []
  const stop = right.subscribe(() => events.push(right.getSnapshot().revision), assert.fail)
  const rename: Edit = { id: canvas.id, set: { name: 'new' } }
  assert.deepEqual(await Promise.all([
    edit('a', 1, card(canvas.id), tab, rename),
    edit('b', 1, { id: canvas.id, set: { color: 'blue' } }),
  ]), [{ revision: 1 }, { revision: 2 }])
  assert.deepEqual(left.getSnapshot(), right.getSnapshot())
  assert.deepEqual(left.getSnapshot().records.find(row => row.id === canvas.id), { ...canvas, name: 'new', color: 'blue' })
  assert.deepEqual(tabs.getSnapshot()?.tabs.map(row => row.id), ['t'])
  assert.ok(Object.isFrozen(tabs.getSnapshot()?.tabs[0]))
  await edit('b', 2, { id: canvas.id, set: { name: 'latest' } })
  assert.deepEqual(await edit('a', 1, card(canvas.id), tab, rename), { revision: 1 })
  assert.deepEqual(events, [1, 2, 3])
  stop()
  const reopened = open()
  const batch = { pageId: 'a', sequence: 1, baseRevision: 0, edits: [card(canvas.id), tab, rename] }
  assert.deepEqual(await reopened.backend[methods.editLayout](batch), { revision: 1 })
  assert.deepEqual(reopened.backend[methods.readLayout]().getSnapshot(), right.getSnapshot())
})

test('closing, deleting and undo update live tabs only after the file commits', async (t) => {
  const { read, edit, tabs, file, open } = fixture(t)
  read()
  const ids = () => tabs.getSnapshot()?.tabs.map(item => item.id)
  const events: unknown[] = []
  tabs.subscribe(() => events.push(ids()), assert.fail)
  await edit('p', 1, { id: 'b', add: {
    type: 'canvas', name: 'B', color: 'rose', order: 1, extent: { mode: 'free' },
  } }, card('b'), tab)
  await edit('p', 2, { id: 'c', set: { closedAt: 1 } })
  await edit('p', 3, { id: 'c', set: { closedAt: null } })
  await edit('p', 4, { id: 'b', set: { deletedAt: 2 } })
  await edit('p', 5, { id: 'b', set: { deletedAt: null } })
  assert.deepEqual(events, [['t'], [], ['t'], [], ['t']])
  const saved = readFileSync(file)
  writeFileSync(file, '{')
  await assert.rejects(edit('p', 6, { id: 't', drop: true }), { code: 'oa:error.unavailable' })
  assert.equal(tabs.getSnapshot(), null)
  assert.equal(events.at(-1), undefined)
  const broken = open()
  assert.throws(broken.backend[methods.readLayout], { code: 'oa:error.invalid' })
  assert.equal(broken.openTabs().getSnapshot(), null)
  assert.equal(readFileSync(file, 'utf8'), '{')
  writeFileSync(file, saved)
  read()
  assert.deepEqual(ids(), ['t'])
  chmodSync(file, 0o644)
  assert.throws(read, { code: 'oa:error.forbidden' })
  assert.equal(tabs.getSnapshot(), null)
})

test('a saved view never advances or broadcasts the canvas, and a damaged view does not block reading', async (t) => {
  const { read, file, view, lastView, open } = fixture(t)
  const feed = read()
  const original = readFileSync(file)
  const changed = t.mock.fn()
  feed.subscribe(changed, assert.fail)
  assert.equal(await lastView(), null)
  const current: LayoutView = { selected: 'b', canvases: {}, cards: {}, reading: { t: { row: 'a/7', offset: -40 } } }
  await lastView({ ...current, selected: 'a' })
  assert.deepEqual(await lastView(current), current)
  assert.deepEqual(await open().backend[methods.lastView](), current)
  for (const broken of ['{', '{"selected":1}', '{"selected":"b","canvases":{},"cards":{},"scroll":{"t":40}}']) {
    writeFileSync(view, broken)
    assert.equal(await lastView(), null)
  }
  assert.deepEqual(readFileSync(file), original)
  assert.equal(changed.mock.callCount(), 0)
  assert.equal(read().getSnapshot().revision, 0)
})

test('a valid batch that overflows the combined document is rejected before replacing the file', async (t) => {
  const { read, edit, file } = fixture(t)
  const source = read()
  const id = source.getSnapshot().records.find(row => row.type === 'canvas')!.id
  const text = 'x'.repeat(4 * 1024 * 1024)
  await edit('p', 1, card(id), tab, { id: 't', set: { state: { set: { a: text } } } })
  const saved = readFileSync(file)
  await assert.rejects(edit('p', 2, { id: 't', set: { state: { set: { b: text } } } }), { code: 'oa:error.overflow' })
  assert.deepEqual(readFileSync(file), saved)
  assert.equal(source.getSnapshot().revision, 1)
  assert.deepEqual(await edit('p', 3, { id: 't', set: { name: 'small' } }), { revision: 2 })
})

test('the root marker follows the first successful write and is repaired only for a valid file', (t) => {
  const { root, file, read, tabs, open } = fixture(t)
  const marker = join(root, 'oa-root.json')
  const original = readFileSync(marker, 'utf8')
  const layout = join(root, 'layout')
  chmodSync(layout, 0o500)
  try {
    assert.throws(read, { code: 'oa:error.unavailable' })
    assert.equal(existsSync(file), false)
    assert.equal(readFileSync(marker, 'utf8'), original)
  } finally { chmodSync(layout, 0o700) }

  chmodSync(root, 0o500)
  try {
    assert.throws(read, { code: 'oa:error.unavailable' })
    assert.equal(tabs.getSnapshot(), null)
    assert.equal(readFileSync(marker, 'utf8'), original)
  } finally { chmodSync(root, 0o700) }
  const saved = readFileSync(file)
  writeFileSync(file, '{')
  assert.throws(open().load, { code: 'oa:error.invalid' })
  assert.equal(readFileSync(marker, 'utf8'), original)
  writeFileSync(file, saved)
  const repaired = open().load()
  assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), { ...JSON.parse(original), canvasCreated: true })
  assert.deepEqual(readFileSync(file), saved)
  assert.deepEqual(read().getSnapshot().records, repaired.records)
})

for (const wholeDirectory of [false, true]) {
  test('missing ' + (wholeDirectory ? 'layout directory' : 'canvas file') + ' cannot become an empty roster after restart', async (t) => {
    const { root, file, read, open, edit } = fixture(t)
    const feed = read()
    const canvas = feed.getSnapshot().records.find(row => row.type === 'canvas')!
    await edit('a', 1, card(canvas.id), tab)
    const before = feed.getSnapshot()
    const backup = join(root, 'backup')
    renameSync(wholeDirectory ? join(root, 'layout') : file, backup)
    const restarted = open()
    const missing = { code: 'oa:error.invalid', message: /layout\/canvas\.json/ }
    assert.throws(restarted.load, missing)
    await assert.rejects(restarted.backend[methods.editLayout]({
      pageId: 'b', sequence: 1, baseRevision: 0, edits: [{ id: canvas.id, set: { name: 'late' } }],
    }), { ...missing, code: 'oa:error.unavailable' })
    assert.equal(restarted.openTabs().getSnapshot(), null)
    assert.equal(existsSync(file), false)
    renameSync(wholeDirectory ? join(backup, 'canvas.json') : backup, file)
    assert.deepEqual(restarted.backend[methods.readLayout]().getSnapshot(), before)
    assert.deepEqual(restarted.openTabs().getSnapshot()?.tabs.map(item => item.id), ['t'])
    assert.deepEqual(await restarted.backend[methods.editLayout]({
      pageId: 'b', sequence: 1, baseRevision: 0, edits: [{ id: canvas.id, set: { name: 'now' } }],
    }), { revision: 2 })
  })
}

test('an evicted add cannot reopen a closed tab or overwrite the later name', async (t) => {
  const { read, edit, open, file } = fixture(t)
  const canvas = read().getSnapshot().records.find(row => row.type === 'canvas')!
  const first = { pageId: 'a', sequence: 1, baseRevision: 0, edits: [
    card(canvas.id), tab, { id: canvas.id, set: { name: 'first' } },
  ] }
  await edit('a', 1, ...first.edits)
  const rename = { id: canvas.id, set: { name: 'newer' } }
  await edit('b', 1, { id: tab.id, drop: true }, rename)
  for (let i = 0; i < 254; i++) await edit('other-' + i, 1, rename)
  assert.deepEqual(await edit('a', 1, ...first.edits), { revision: 1 })
  await edit('evict', 1, rename)
  const saved = readFileSync(file)
  const restarted = open()
  const snapshot = restarted.load()
  assert.equal(snapshot.revision, 257)
  await assert.rejects(restarted.backend[methods.editLayout](first), { code: 'oa:error.receipt-expired' })
  assert.deepEqual(restarted.openTabs().getSnapshot()?.tabs, [])
  assert.deepEqual(restarted.load().records.filter(row => row.type === 'canvas'), [{ ...canvas, name: 'newer' }])
  assert.equal(restarted.load().records.some(row => row.type === 'card'), false)
  assert.deepEqual(readFileSync(file), saved)
})
