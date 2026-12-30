import assert from 'node:assert/strict'
import { chmodSync, linkSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { privateFile } from '../src/index.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-file-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return { root, file: privateFile(root, 'record', 3), path: join(root, 'record') }
}

test('only absence reads as undefined, a rejected write leaves the last bytes intact', (t) => {
  const { root, file, path } = fixture(t)
  assert.equal(file.read(), undefined)
  file.write('海')
  assert.equal(statSync(path).mode & 0o777, 0o600)
  assert.throws(() => file.write('海a'), { code: 'oa:error.overflow' })
  assert.equal(file.read(), '海')
  writeFileSync(path, 'abcd')
  assert.throws(file.read, { code: 'oa:error.overflow' })
  writeFileSync(path, Uint8Array.of(255))
  assert.throws(file.read, TypeError)
  assert.deepEqual(readdirSync(root), ['record'])
})

test('private files reject traversal, redirected entries and exposed permissions', (t) => {
  const { root, file, path } = fixture(t)
  const denied = { code: 'oa:error.forbidden' }
  assert.throws(() => privateFile(root, '../record', 3), denied)
  const other = join(root, 'other')
  writeFileSync(other, 'old', { mode: 0o600 })
  for (const redirect of [symlinkSync, linkSync]) {
    redirect(other, path)
    assert.throws(file.read, denied)
    assert.throws(() => file.write('new'), denied)
    file.replace('new')
    assert.equal(file.read(), 'new')
    rmSync(path)
    assert.equal(privateFile(root, 'other', 3).read(), 'old')
  }
  file.write('new')
  chmodSync(path, 0o644)
  assert.throws(file.read, denied)
  assert.throws(() => file.write('bad'), denied)
})
