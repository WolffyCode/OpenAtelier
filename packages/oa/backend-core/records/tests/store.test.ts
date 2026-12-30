import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { BackendError } from '@openatelier/contracts-backend'
import { openRecords, privateFile } from '../src/index.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-records-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'test.json')
  function open() {
    return openRecords(privateFile(root, 'test.json', 128 * 1024), {
      name: '样品 test.json',
      initial: () => 0,
      parse(value) {
        if (typeof value !== 'number' || value < 0) throw new BackendError('oa:error.invalid')
        return value
      },
      apply: (n, edits: readonly number[]) => edits.reduce((total, value) => total + value, n),
    })
  }
  return { root, path, open, ...open() }
}
const batch = (pageId: string, sequence = 1, delta = 1, baseRevision = 0) =>
  ({ pageId, sequence, baseRevision, edits: [delta] })

test('the file already holds the receipt and records when listeners run, including after a restart', (t) => {
  const { open, source, load, edit } = fixture(t)
  const first = load()
  assert.deepEqual(first, { revision: 0, records: 0 })
  const seen: unknown[] = []
  const stop = source.subscribe(() => {
    const restarted = open()
    seen.push(restarted.edit(batch('a')), restarted.load())
  }, assert.fail)
  assert.deepEqual(edit(batch('a')), { revision: 1 })
  assert.deepEqual(edit(batch('a')), { revision: 1 })
  assert.deepEqual(edit(batch('b', 1, 5)), { revision: 2 })
  assert.deepEqual(seen, [
    { revision: 1 }, { revision: 1, records: 1 }, { revision: 1 }, { revision: 2, records: 6 },
  ])
  stop()
  assert.deepEqual(edit(batch('a', 2)), { revision: 3 })
  assert.deepEqual(edit(batch('a')), { revision: 3 })
  assert.deepEqual(open().load(), { revision: 3, records: 7 })
  assert.equal(seen.length, 4)
})

test('a no-op advances the durable revision exactly once and an invalid batch leaves its sequence available', (t) => {
  const { source, load, edit, open } = fixture(t)
  const first = load()
  const changed = t.mock.fn()
  source.subscribe(changed, assert.fail)
  const unchanged = batch('a', 1, 0)
  assert.deepEqual(edit(unchanged), { revision: 1 })
  assert.deepEqual(source.getSnapshot(), { revision: 1, records: first.records })
  assert.deepEqual(open().edit(unchanged), { revision: 1 })
  assert.deepEqual(edit(unchanged), { revision: 1 })
  assert.throws(() => edit(batch('a', 2, -1)), { code: 'oa:error.invalid' })
  assert.equal(changed.mock.callCount(), 1)
  assert.deepEqual(edit(batch('a', 2)), { revision: 2 })
  assert.equal(changed.mock.callCount(), 2)
})

test('a failed write advances neither the revision nor the receipt, and retry publishes once', (t) => {
  const { root, path, load, source, edit } = fixture(t)
  const first = load()
  const original = readFileSync(path)
  const changed = t.mock.fn()
  source.subscribe(changed, assert.fail)
  chmodSync(root, 0o500)
  try {
    assert.throws(() => edit(batch('a')), { code: 'oa:error.unavailable' })
    assert.equal(source.getSnapshot(), first)
    assert.equal(changed.mock.callCount(), 0)
    assert.deepEqual(readFileSync(path), original)
  } finally { chmodSync(root, 0o700) }
  edit(batch('a'))
  assert.equal(changed.mock.callCount(), 1)
  assert.deepEqual(load(), { revision: 1, records: 1 })
})

test('a failed read invalidates subscribers, blocks overwrites and never initializes a lost file', (t) => {
  const { path, source, edit, load, open } = fixture(t)
  edit(batch('a'))
  const saved = readFileSync(path, 'utf8')
  const failure = t.mock.fn()
  const changed = t.mock.fn()
  source.subscribe(changed, failure)
  for (const body of ['{', 'null', saved.replace('"records":1', '"records":2')]) {
    writeFileSync(path, body)
    assert.throws(() => open().load(), { code: 'oa:error.invalid', message: '样品 test.json 的内容坏了，请放回完好的文件。' })
    // Nothing is wrong with the edit, so the page must not take this for a refusal.
    assert.throws(() => open().edit(batch('a', 2)), { code: 'oa:error.unavailable', message: /test\.json 的内容坏了/ })
    assert.throws(() => edit(batch('a', 2)), { code: 'oa:error.unavailable', message: /test\.json 被换过/ })
    assert.throws(() => source.getSnapshot())
    assert.equal(readFileSync(path, 'utf8'), body)
  }
  assert.ok(failure.mock.callCount() > 0)
  unlinkSync(path)
  assert.throws(load, { code: 'oa:error.conflict' })
  assert.equal(changed.mock.callCount(), 0)
  writeFileSync(path, saved, { mode: 0o600 })
  assert.deepEqual(load(), { revision: 1, records: 1 })
  assert.equal(changed.mock.callCount(), 1)
})

test('receipt retention follows the latest write from each of 256 pages', (t) => {
  const { edit, open } = fixture(t)
  for (let i = 0; i < 256; i++) edit(batch(String(i)))
  edit(batch('0', 2))
  edit(batch('256'))
  const next = open()
  assert.deepEqual(next.edit(batch('0', 2)), { revision: 257 })
  assert.deepEqual(next.edit(batch('2')), { revision: 3 })
  assert.throws(() => next.edit(batch('1')), { code: 'oa:error.receipt-expired' })
  assert.deepEqual(next.load(), { revision: 258, records: 258 })
})

test('a throwing listener cannot turn a durable write into a rejection or hide it from another reader', (t) => {
  const { source, edit, load } = fixture(t)
  load()
  const log = t.mock.method(console, 'error', () => {})
  const changed = t.mock.fn()
  source.subscribe(() => { throw new Error('private content') }, assert.fail)
  source.subscribe(changed, assert.fail)
  assert.deepEqual(edit(batch('a')), { revision: 1 })
  assert.equal(changed.mock.callCount(), 1)
  assert.equal(log.mock.callCount(), 1)
  assert.doesNotMatch(JSON.stringify(log.mock.calls), /private content/)
})

for (const reopen of [false, true]) {
  test('lost answers and undelivered first batches on both sides of eviction, reopen=' + reopen, (t) => {
    const f = fixture(t)
    const lost = batch('lost', 1, 7)
    const delayed = batch('delayed', 1, 3)
    const neverArrived = batch('never-arrived', 1, 100)
    f.edit(lost)
    for (let i = 0; i < 254; i++) f.edit(batch('other-' + i, 1, 0))
    const before = reopen ? f.open() : f
    assert.deepEqual(before.edit(lost), { revision: 1 })
    assert.deepEqual(before.edit(delayed), { revision: 256 })
    assert.deepEqual(before.edit(lost), { revision: 1 })
    assert.deepEqual(before.load(), { revision: 256, records: 10 })
    const eviction = batch('last', 1, 0, 256)
    chmodSync(f.root, 0o500)
    try {
      assert.throws(() => before.edit(eviction), { code: 'oa:error.unavailable' })
      assert.deepEqual(before.edit(lost), { revision: 1 })
    } finally { chmodSync(f.root, 0o700) }
    assert.deepEqual(before.edit(eviction), { revision: 257 })
    const after = reopen ? f.open() : before
    assert.deepEqual(after.load(), { revision: 257, records: 10 })
    const file = readFileSync(f.path)
    const changed = t.mock.fn()
    after.source.subscribe(changed, assert.fail)
    for (const request of [lost, neverArrived]) {
      assert.throws(() => after.edit(request), { code: 'oa:error.receipt-expired' })
    }
    assert.equal(changed.mock.callCount(), 0)
    assert.deepEqual(readFileSync(f.path), file)
    assert.deepEqual(after.edit(delayed), { revision: 256 })
    // A first transmission at the eviction boundary cannot have been committed at that boundary.
    assert.deepEqual(after.edit(batch('equal', 1, 5, 1)), { revision: 258 })
    assert.throws(() => after.edit(batch('older', 1, 2, 1)), { code: 'oa:error.receipt-expired' })
    assert.deepEqual(after.edit(batch('lost', 2, 1, 258)), { revision: 259 })
    assert.deepEqual(after.edit(lost), { revision: 259 })
    assert.deepEqual(f.open().load(), { revision: 259, records: 16 })
    assert.equal(changed.mock.callCount(), 2)
  })
}

test('an impossible base or damaged eviction history cannot authorize a replay', (t) => {
  const { path, open, edit } = fixture(t)
  assert.throws(() => edit(batch('future', 1, 1, 1)), { code: 'oa:error.invalid' })
  edit(batch('a'))
  const original = JSON.parse(readFileSync(path, 'utf8')).data
  for (const evictedRevision of [undefined, -1, 0.5, 1, 2]) {
    const data = { ...original, evictedRevision }
    const checksum = createHash('sha256').update(JSON.stringify(data)).digest('hex')
    writeFileSync(path, JSON.stringify({ checksum, data }))
    assert.throws(open().load, { code: 'oa:error.invalid' })
  }
})
