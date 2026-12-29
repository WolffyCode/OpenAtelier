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
  const store = openLayout(root, 's', 'w')
  const first = { ...store.load(), layout: JSON.stringify({ draft: 'oa:chat 画布' }) }
  return { root, base, store, first }
}

test('optimistic revisions are shared across windows and survive reopening', (t) => {
  const { store, first, root } = fixture(t)
  const other = openLayout(root, 's', 'w')
  assert.deepEqual(other.load(), { instanceId: 's', workspaceId: 'w', revision: 0, layout: null })
  const saved = store.save(first)
  assert.deepEqual(saved, { ...first, revision: 1 })
  assert.deepEqual(other.load(), saved)
  assert.throws(() => other.save(first), { code: 'oa:error.conflict' })
  const second = other.save({ ...first, revision: 1, layout: '{"cards":[]}' })
  assert.deepEqual(store.load(), second)
  assert.deepEqual(openLayout(root, 's', 'w').load(), second)
  assert.equal(second.revision, 2)
  const files = readdirSync(root)
  assert.equal(files.length, 1)
  assert.equal(statSync(join(root, files[0]!)).mode & 0o777, 0o600)
})

test('workspace and instance are separate scopes and cannot write through one another', (t) => {
  const { store, first, root } = fixture(t)
  const saved = store.save(first)
  for (const scope of [{ instanceId: 'other', workspaceId: 'w' }, { instanceId: 's', workspaceId: '../other' }]) {
    const another = openLayout(root, scope.instanceId, scope.workspaceId)
    assert.equal(another.load().layout, null)
    assert.throws(() => another.save(first), { code: 'oa:error.forbidden' })
    assert.throws(() => store.save({ ...first, ...scope }), { code: 'oa:error.forbidden' })
    another.save({ ...first, ...scope, layout: '{}' })
  }
  assert.deepEqual(store.load(), saved)
  assert.equal(readdirSync(root).length, 3)
})

test('a corrupt or missing document is never reset by a write', (t) => {
  const { store, first, root } = fixture(t)
  store.save(first)
  const file = join(root, readdirSync(root)[0]!)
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
  const file = join(root, readdirSync(root)[0]!)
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
