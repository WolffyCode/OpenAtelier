/** Two authenticated browser clients and the real application gateway, without a model request. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { test } from 'node:test'
import { methods, type EditBatch, type LayoutFeed, type PluginStream } from '@openatelier/contracts-backend'
import { startWeb } from '../src/server.ts'
import { browser } from './browser.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

function reader(stream: PluginStream<LayoutFeed>) {
  const iterator = stream[Symbol.asyncIterator]()
  return async () => {
    const next = await iterator.next()
    assert.equal(next.done, false)
    return next.value
  }
}

test('two clients receive one shared revision per change, and restart preserves receipts and the independent view',
  { timeout: 30_000 }, async t => {
    const root = realpathSync(mkdtempSync('/tmp/oa-shared-canvas-'))
    const { file, executablePath } = deployment(root, 'claude')
    isolatedLogin(root, executablePath)
    const connect = browser(t)
    let app = await startWeb(file)
    t.after(async () => {
      await app.close()
      discard(root)
    })
    const a = await connect(app.issueLaunchUrl())
    const b = await connect(app.issueLaunchUrl())
    const left = reader(a.backend[methods.readLayout]())
    const right = reader(b.backend[methods.readLayout]())
    const [initial, other] = await Promise.all([left(), right()])
    assert.deepEqual(other, initial)
    assert.equal(initial.records.filter(row => row.type === 'canvas').length, 1)
    const canvas = initial.records.find(row => row.type === 'canvas')!
    assert.equal(initial.revision, 0)
    const view = { selected: canvas.id, canvases: {}, cards: {}, reading: {} }
    assert.equal(await a.backend[methods.lastView](), null)
    assert.deepEqual(await a.backend[methods.lastView](view), view)
    const first: EditBatch = { pageId: 'a', sequence: 1, baseRevision: 0, edits: [{ id: canvas.id, set: { name: 'first' } }] }
    assert.deepEqual(await a.backend[methods.editLayout](first), { revision: 1 })
    const one = await right()
    assert.equal(one.revision, 1)
    assert.deepEqual(await left(), one)
    assert.deepEqual(await b.backend[methods.editLayout]({
      pageId: 'b', sequence: 1, baseRevision: one.revision, edits: [{ id: canvas.id, set: { name: 'second', color: 'blue' } }],
    }), { revision: 2 })
    const two = await left()
    assert.deepEqual(await right(), two)
    assert.equal(two.revision, 2)
    assert.deepEqual(two.records.find(item => item.id === canvas.id), { ...canvas, name: 'second', color: 'blue' })
    a.close()
    b.close()
    await app.close()
    app = await startWeb(file)
    const c = await connect(app.issueLaunchUrl())
    try {
      assert.deepEqual(await c.backend[methods.editLayout](first), { revision: 1 })
      assert.deepEqual(await reader(c.backend[methods.readLayout]())(), two)
      assert.deepEqual(await c.backend[methods.lastView](), view)
    } finally { c.close() }
  })

test('a restarted gateway distinguishes an expired edit from a fresh edit on an idle page', { timeout: 30_000 }, async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-receipts-'))
  const { file, executablePath } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const connect = browser(t)
  let app = await startWeb(file)
  t.after(async () => {
    await app.close()
    discard(root)
  })
  const page = await connect(app.issueLaunchUrl())
  const initial = await reader(page.backend[methods.readLayout]())()
  const canvas = initial.records.find(row => row.type === 'canvas')!
  const rename = (pageId: string, baseRevision: number, name: string): EditBatch => ({
    pageId, baseRevision, sequence: 1, edits: [{ id: canvas.id, set: { name } }],
  })
  const first = rename('idle', initial.revision, 'first')
  const delayed = rename('delayed', initial.revision, 'never sent')
  const send = page.backend[methods.editLayout]
  await send(first)
  for (let i = 1; i <= 255; i++) {
    assert.deepEqual(await send(rename('page-' + i, i, 'latest')), { revision: i + 1 })
  }
  assert.deepEqual(await send(first), { revision: 1 })
  await send(rename('evict', 256, 'latest'))
  const expired = { code: 'oa:error.receipt-expired' }
  await assert.rejects(send(first), expired)
  await assert.rejects(send(delayed), expired)
  page.close()
  await app.close()
  app = await startWeb(file)
  const again = await connect(app.issueLaunchUrl())
  try {
    const submit = again.backend[methods.editLayout]
    await assert.rejects(submit(first), expired)
    await assert.rejects(submit(delayed), expired)
    const next = reader(again.backend[methods.readLayout]())
    const snapshot = await next()
    assert.equal(snapshot.revision, 257)
    assert.deepEqual(snapshot.records.find(row => row.id === canvas.id), { ...canvas, name: 'latest' })
    const fresh = { ...rename('idle', snapshot.revision, 'new edit'), sequence: 2 }
    assert.deepEqual(await submit(fresh), { revision: 258 })
    assert.deepEqual((await next()).records.find(row => row.id === canvas.id), { ...canvas, name: 'new edit' })
  } finally { again.close() }
})
