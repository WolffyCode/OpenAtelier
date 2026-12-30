import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  applyEdits, BackendError, fitsLayout, methods, PluginFeed,
  type Edit, type EditBatch, type EditReceipt, type LayoutData, type LayoutFeed,
} from '@openatelier/contracts-backend'
import { LayoutRecords } from '../src/records.ts'

const records: LayoutData = [
  { id: 'root', type: 'layout', primary: 'a' },
  { id: 'a', type: 'canvas', name: 'A', color: 'blue', order: 0, extent: { mode: 'free' } },
  { id: 'c', type: 'card', canvasId: 'a', rect: { x: 0, y: 0, w: 480, h: 360 } },
  { id: 't', type: 'tab', cardId: 'c', order: 0, kind: 'oa:chat', hostId: 'host', state: { keep: 1 } },
]
const initial = { hostId: 'host', revision: 4, records }
const move = (x: number): Edit => ({ id: 'c', set: { rect: { x, y: 0, w: 480, h: 360 } } })
const name = (name: string): Edit => ({ id: 'a', set: { name } })
const draft = (text: string): Edit => ({ id: 't', set: { state: { set: { text } } } })
const tick = () => new Promise<void>(resolve => setImmediate(resolve))

function connection() {
  const feed = new PluginFeed<LayoutFeed>(() => { released++ }, 'feed')
  const writes: { batch: EditBatch; done: PromiseWithResolvers<EditReceipt> }[] = []
  let released = 0
  return {
    feed, writes, released: () => released,
    [methods.readLayout]: () => feed,
    [methods.editLayout](batch: EditBatch) {
      const done = Promise.withResolvers<EditReceipt>()
      writes.push({ batch, done })
      return done.promise
    },
  }
}

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const display: LayoutFeed[] = []
  const errors: unknown[] = []
  const report = t.mock.fn((error: unknown, _isUndone?: boolean) => { errors.push(error) })
  const page = new LayoutRecords(value => display.push(value), report)
  t.after(() => page.suspend())
  const first = connection()
  first.feed.push(initial)
  await page.resume(first)
  return { page, display, errors, first, report, view: () => display.at(-1)! }
}

test('the first edit opens a 100 ms window and an outstanding batch never changes', async (t) => {
  const { page, first: { writes }, view } = await setup(t)
  page.edit([move(1)])
  t.mock.timers.tick(99)
  page.edit([name('B'), move(2)])
  assert.deepEqual(view().records, applyEdits(records, [move(2), name('B')]))
  assert.equal(writes.length, 0)
  t.mock.timers.tick(1)
  assert.equal(writes.length, 1)
  const batch = structuredClone(writes[0]!.batch)
  assert.deepEqual(batch.edits, [move(2), name('B')])
  assert.equal(batch.sequence, 1)
  assert.equal(batch.baseRevision, initial.revision)
  page.edit([move(3)])
  t.mock.timers.tick(100)
  page.edit([move(4)])
  t.mock.timers.tick(100)
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0]!.batch, batch)
  writes[0]!.done.resolve({ revision: 5 })
  await tick()
  assert.equal(writes.length, 2)
  assert.deepEqual(writes[1]!.batch, { ...batch, sequence: 2, edits: [move(4)] })
  assert.equal(page.dirty, true)
  writes[1]!.done.resolve({ revision: 6 })
  await tick()
  assert.equal(page.dirty, false)
})

test('a receipt does not remove an edit until the feed reaches or passes its revision', async (t) => {
  const { page, first: { feed, writes }, display, view } = await setup(t)
  page.edit([move(20)])
  const saved = page.save()
  writes[0]!.done.resolve({ revision: 6 })
  await saved
  feed.push({ ...initial, revision: 5, records: applyEdits(records, [name('remote')]) })
  await tick()
  assert.deepEqual(view().records, applyEdits(records, [move(20), name('remote')]))
  assert.ok(display.slice(1).every(snapshot => snapshot.records[2]?.type === 'card' && snapshot.records[2].rect.x === 20))
  feed.push({ ...initial, revision: 7, records: applyEdits(records, [move(30)]) })
  await tick()
  assert.deepEqual(view().records, applyEdits(records, [move(30)]))
  const count = display.length
  for (const revision of [7, 6]) {
    feed.push({ ...initial, revision })
    await tick()
  }
  assert.equal(display.length, count)
  t.mock.timers.tick(1000)
  assert.equal(writes.length, 1)
})

test('a push before the receipt cannot settle a save or discard edits made while saving', async (t) => {
  const { page, first: { feed, writes }, view } = await setup(t)
  page.edit([move(1)])
  let saved = false
  const saving = page.save().then(() => { saved = true })
  feed.push({ ...initial, revision: 6, records: applyEdits(records, [move(2)]) })
  await tick()
  page.edit([name('second')])
  assert.equal(saved, false)
  writes[0]!.done.resolve({ revision: 5 })
  await tick()
  assert.deepEqual(view().records, applyEdits(records, [move(2), name('second')]))
  assert.equal(saved, false)
  assert.equal(writes.length, 2)
  writes[1]!.done.resolve({ revision: 7 })
  await saving
  assert.equal(saved, true)
})

test('two interruptions replay only the same unconfirmed batch after each first snapshot', async (t) => {
  const { page, first, view, errors } = await setup(t)
  page.edit([move(2)])
  const saving = page.save()
  const original = structuredClone(first.writes[0]!.batch)
  page.suspend()
  await assert.rejects(saving, { code: 'oa:error.offline' })
  assert.equal(first.released(), 1)
  page.edit([name('offline')])
  await assert.rejects(page.save(), { code: 'oa:error.offline' })
  const second = connection()
  const opening = page.resume(second)
  t.mock.timers.tick(1000)
  assert.equal(second.writes.length, 0)
  second.feed.push({ ...initial, revision: 5, records: applyEdits(records, [move(2)]) })
  await opening
  assert.equal(view().revision, 5)
  assert.deepEqual(second.writes[0]!.batch, original)
  const third = connection()
  third.feed.push({ ...initial, revision: 6, records: applyEdits(records, [move(2)]) })
  await page.resume(third)
  first.writes[0]!.done.resolve({ revision: 8 })
  second.writes[0]!.done.reject(new BackendError('oa:error.invalid'))
  await tick()
  assert.deepEqual(errors, [])
  assert.equal(third.writes.length, 1)
  assert.deepEqual(third.writes[0]!.batch, original)
  assert.deepEqual(view().records, applyEdits(records, [move(2), name('offline')]))
  third.writes[0]!.done.resolve({ revision: 5 })
  await tick()
  assert.deepEqual(third.writes[1]!.batch, { ...original, sequence: 2, baseRevision: 6, edits: [name('offline')] })
  third.writes[1]!.done.resolve({ revision: 7 })
  await tick()
  assert.equal(page.dirty, false)
})

test('offline typing beyond 7 MiB keeps only the last value per field and per state key', async (t) => {
  const { page, view } = await setup(t)
  page.suspend()
  page.edit([{ id: 't', set: { state: { set: { cleared: 'old' }, drop: ['back'] } } }])
  const text = 'x'.repeat(8192)
  for (let i = 0; i < 1000; i++) page.edit([draft(text + i), move(i)])
  page.edit([{ id: 't', set: { state: { set: { back: null }, drop: ['cleared'] } } }])
  const next = connection()
  next.feed.push(initial)
  await page.resume(next)
  const batch = next.writes[0]!.batch
  assert.ok(fitsLayout(batch))
  assert.equal(batch.edits.length, 2)
  assert.deepEqual(batch.edits[0], { id: 't', set: { state: { set: { text: text + 999, back: null }, drop: ['cleared'] } } })
  assert.deepEqual(batch.edits[1], move(999))
  assert.deepEqual(view().records, applyEdits(records, batch.edits))
})

for (const code of ['oa:error.invalid', 'oa:error.overflow'] as const) {
  test(code + ' rolls back only the rejected batch and rejects the waiting save', async (t) => {
    const { page, view, errors, first: { writes } } = await setup(t)
    page.edit([move(12)])
    const saving = page.save()
    page.edit([draft('next')])
    const error = new BackendError(code)
    writes[0]!.done.reject(error)
    await assert.rejects(saving, { code })
    assert.deepEqual(errors, [error])
    assert.deepEqual(view().records, applyEdits(records, [draft('next')]))
    assert.deepEqual(writes[1]!.batch.edits, [draft('next')])
    const retry = page.save()
    writes[1]!.done.resolve({ revision: 5 })
    await retry
    assert.equal(page.dirty, false)
  })
}

test('a disk failure holds the original batch until explicit save and never claims success', async (t) => {
  const { page, first: { writes }, view, errors } = await setup(t)
  page.edit([name('retained')])
  const saving = page.save()
  const error = new BackendError('oa:error.unavailable')
  writes[0]!.done.reject(error)
  await assert.rejects(saving, { code: error.code })
  page.edit([draft('later')])
  t.mock.timers.tick(60_000)
  assert.equal(writes.length, 1)
  assert.equal(page.dirty, true)
  assert.deepEqual(errors, [error])
  assert.deepEqual(view().records, applyEdits(records, [name('retained'), draft('later')]))
  const retry = page.save()
  assert.equal(page.save(), retry)
  assert.deepEqual(writes[1]!.batch, writes[0]!.batch)
  writes[1]!.done.resolve({ revision: 5 })
  await tick()
  assert.deepEqual(writes[2]!.batch.edits, [draft('later')])
  writes[2]!.done.resolve({ revision: 6 })
  await retry
  assert.equal(page.dirty, false)
})

test('losing the subscription rejects a save even before the pending write returns', async (t) => {
  const { page, first, errors } = await setup(t)
  page.edit([move(18)])
  const saving = page.save()
  first.feed.end()
  await assert.rejects(saving, { code: 'oa:error.offline' })
  assert.equal(errors.length, 1)
  const second = connection()
  const opening = page.resume(second)
  second.feed.push({ ...initial, records: [] })
  await assert.rejects(opening, { code: 'oa:error.invalid' })
  first.writes[0]!.done.resolve({ revision: 5 })
  await tick()
  assert.equal(second.writes.length, 0)
  assert.equal(page.dirty, true)
  await assert.rejects(page.save(), { code: 'oa:error.offline' })
})

test('a replacement before the first snapshot cancels the old reader without publishing its value', async (t) => {
  const { page, display } = await setup(t)
  const old = connection()
  const next = connection()
  const opening = page.resume(old)
  old.feed.push({ ...initial, revision: 10 })
  next.feed.push({ ...initial, revision: 0 })
  const ready = page.resume(next)
  await assert.rejects(opening, { code: 'oa:error.offline' })
  await ready
  assert.deepEqual(display.map(value => value.revision), [4, 0])
  assert.equal(old.released(), 1)
  page.suspend()
  await assert.rejects(page.save(), { code: 'oa:error.offline' })
})

test('a page never resends an acknowledged edit when the feed was cut before the matching snapshot', async (t) => {
  const { page, first, view } = await setup(t)
  page.edit([name('stored')])
  const saving = page.save()
  first.writes[0]!.done.resolve({ revision: 5 })
  await saving
  const next = connection()
  next.feed.push({ ...initial, revision: 6, records: applyEdits(records, [name('newer')]) })
  await page.resume(next)
  assert.equal(next.writes.length, 0)
  assert.deepEqual(view().records, applyEdits(records, [name('newer')]))
})

test('a tab edit before a close cannot move a later drag ahead of that close', async (t) => {
  const { page, view, first: { writes } } = await setup(t)
  const actions: Edit[] = [
    { id: 'new', add: { type: 'card', canvasId: 'a', rect: { x: 5, y: 4, w: 300, h: 260 } } },
    { id: 'other', add: { type: 'tab', cardId: 'new', order: 0, kind: 'oa:grid' } },
    draft('keep'),
    { id: 't', set: { name: 'keep' } },
    { id: 'c', set: { closedAt: 1 } },
    { id: 't', set: { cardId: 'new', order: 2 } },
  ]
  page.edit(actions)
  assert.deepEqual(view().records, applyEdits(records, actions))
  t.mock.timers.tick(100)
  assert.deepEqual(applyEdits(records, writes[0]!.batch.edits), view().records)
})

test('editing a draft across close and undo keeps one state patch and preserves other fields', async (t) => {
  const { page, view, first: { writes } } = await setup(t)
  const actions: Edit[] = [
    { id: 't', set: { name: 'before', state: { set: { text: '1', flag: null } } } },
    { id: 'c', set: { closedAt: 1 } },
    draft('2'),
    { id: 'c', set: { closedAt: null } },
    { id: 't', set: { name: 'after', state: { set: { text: '3' }, drop: ['flag'] } } },
  ]
  for (const action of actions) page.edit([action])
  assert.deepEqual(view().records, applyEdits(records, actions))
  t.mock.timers.tick(100)
  const { edits } = writes[0]!.batch
  assert.deepEqual(edits.filter(e => 'set' in e && 'state' in e.set),
    [{ id: 't', set: { state: { set: { text: '3' }, drop: ['flag'] } } }])
  assert.deepEqual(applyEdits(records, edits), view().records)
})

test('a rejected new canvas does not strand a later batch that refers to that canvas', async (t) => {
  const { page, view, first: { writes }, errors } = await setup(t)
  page.edit([{ id: 'b', add: { type: 'canvas', name: 'B', order: 1, color: 'teal', extent: { mode: 'free' } } }])
  const saving = page.save()
  page.edit([
    { id: 'new', add: { type: 'card', canvasId: 'b', rect: { x: 0, y: 0, w: 500, h: 300 } } },
    { id: 'tab', add: { type: 'tab', kind: 'oa:grid', cardId: 'new', order: 0 } },
  ])
  writes[0]!.done.reject(new BackendError('oa:error.overflow'))
  await assert.rejects(saving, { code: 'oa:error.overflow' })
  assert.equal(writes.length, 2)
  assert.deepEqual(view(), initial)
  const next = page.save()
  page.edit([name('still editable')])
  assert.deepEqual(view().records, applyEdits(records, [name('still editable')]))
  writes[1]!.done.reject(new BackendError('oa:error.invalid'))
  await assert.rejects(next, { code: 'oa:error.invalid' })
  assert.equal(errors.length, 2)
  const saved = page.save()
  assert.deepEqual(writes[2]!.batch.edits, [name('still editable')])
  writes[2]!.done.resolve({ revision: 5 })
  await saved
})

test('an edit right after a rejected new canvas is kept while another one for that canvas still waits', async (t) => {
  const { page, view, first: { writes } } = await setup(t)
  page.edit([{ id: 'b', add: { type: 'canvas', name: 'B', order: 1, color: 'teal', extent: { mode: 'free' } } }])
  t.mock.timers.tick(100)
  page.edit([{ id: 'new', add: { type: 'card', canvasId: 'b', rect: { x: 0, y: 0, w: 500, h: 300 } } },
    { id: 'tab', add: { type: 'tab', kind: 'oa:grid', cardId: 'new', order: 0 } }])
  writes[0]!.done.reject(new BackendError('oa:error.overflow'))
  await tick()
  page.edit([name('kept')])
  assert.deepEqual(view().records, applyEdits(records, [name('kept')]))
  assert.equal(writes.length, 2)
  writes[1]!.done.reject(new BackendError('oa:error.invalid'))
  await tick()
  t.mock.timers.tick(100)
  assert.deepEqual(writes[2]!.batch.edits, [name('kept')])
})

test('the first send captures the latest revision even if the intervening push changed no fields', async (t) => {
  const { page, first: { feed, writes }, view } = await setup(t)
  page.edit([name('A')])
  feed.push({ ...initial, revision: 5 })
  await tick()
  assert.equal(view().revision, 5)
  const saving = page.save()
  assert.equal(writes[0]!.batch.baseRevision, 5)
  writes[0]!.done.resolve({ revision: 6 })
  await saving
  feed.push({ ...initial, revision: 6 })
  await tick()
  assert.equal(view().revision, 6)
  page.edit([move(2)])
  t.mock.timers.tick(100)
  assert.equal(writes[1]!.batch.baseRevision, 6)
})

test('an evicted receipt rolls back only that preview, fails save and never reissues the old change', async (t) => {
  const { page, first, view, errors, report } = await setup(t)
  page.edit([name('old')])
  t.mock.timers.tick(100)
  const original = structuredClone(first.writes[0]!.batch)
  page.suspend()
  page.edit([move(3)])
  const next = connection()
  const latest = { ...initial, revision: 261, records: applyEdits(records, [name('other window')]) }
  next.feed.push(latest)
  await page.resume(next)
  assert.deepEqual(next.writes[0]!.batch, original)
  const saving = page.save()
  next.writes[0]!.done.reject(new BackendError('oa:error.receipt-expired'))
  const expected = { code: 'oa:error.receipt-expired', message: '有一处改动没法确认存上没有，请看一下' }
  await assert.rejects(saving, expected)
  assert.equal(errors.length, 1)
  assert.ok(errors[0] instanceof BackendError)
  assert.equal(errors[0].code, expected.code)
  assert.equal(errors[0].message, expected.message)
  assert.deepEqual(report.mock.calls[0]!.arguments, [errors[0], true])
  assert.deepEqual(view().records, applyEdits(latest.records, [move(3)]))
  assert.equal(next.writes.length, 2)
  assert.deepEqual(next.writes[1]!.batch, {
    pageId: original.pageId, sequence: 2, baseRevision: latest.revision, edits: [move(3)],
  })
  const remaining = page.save()
  next.writes[1]!.done.resolve({ revision: 262 })
  await remaining
  next.feed.push({ ...latest, revision: 262, records: applyEdits(latest.records, [move(3)]) })
  await tick()
  t.mock.timers.tick(60_000)
  assert.equal(next.writes.length, 2)
  assert.equal(page.dirty, false)
})

test('a receipt no newer than the first send cannot confirm a new batch', async (t) => {
  const { page, first: { writes } } = await setup(t)
  page.edit([name('A')])
  const saving = page.save()
  writes[0]!.done.resolve({ revision: initial.revision })
  await assert.rejects(saving, { code: 'oa:error.unconfirmed' })
  assert.equal(page.dirty, true)
  const retry = page.save()
  assert.deepEqual(writes[1]!.batch, writes[0]!.batch)
  writes[1]!.done.resolve({ revision: initial.revision + 1 })
  await retry
})

test('an older page saves its own edits without interpreting newer snapshots or discarding refused text', async (t) => {
  const { page, view } = await setup(t)
  page.suspend()
  page.edit([move(12), draft('unsent')])
  const next = connection()
  page.forReload({ ...next, [methods.readLayout]: () => assert.fail('must not load a different layout') })
  const preview = view()
  const failed = page.save()
  const first = next.writes[0]!
  first.done.reject(new BackendError('oa:error.invalid'))
  await assert.rejects(failed, { code: 'oa:error.invalid' })
  assert.ok(page.dirty)
  assert.deepEqual(view(), preview)
  const saved = page.save()
  assert.deepEqual(next.writes[1]!.batch, first.batch)
  page.edit([draft('still typing')])
  next.writes[1]!.done.resolve({ revision: 5 })
  await tick()
  assert.deepEqual(next.writes[2]!.batch.edits, [draft('still typing')])
  next.writes[2]!.done.resolve({ revision: 6 })
  await saved
  assert.equal(page.dirty, false)
})
