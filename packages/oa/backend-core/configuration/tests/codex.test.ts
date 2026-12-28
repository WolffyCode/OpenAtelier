/** Private settings must survive restart unchanged and reject unowned or unsafe paths. */
import assert from 'node:assert/strict'
import {
  chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { prepareSettings, snapshotsDisabled } from '../src/codex.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-snapshot-'))
  t.after(() => rmSync(root, { recursive: true }))
  const data = join(root, 'data')
  const home = join(data, 'home')
  const other = join(root, 'other')
  for (const path of [data, home, other]) mkdirSync(path, { mode: 0o700 })
  const dir = join(home, '.codex')
  const file = join(dir, 'config.toml')
  return { data, home, other, dir, file, prepare: () => prepareSettings(data, home) }
}

test('the native feature table must confirm both mechanisms are off', () => {
  const current = 'shell_snapshot                           stable             false'
  const next = 'shell_snapshot_v2                        under development  false'
  assert.equal(snapshotsDisabled([current, 'other stable true', next].join('\n')), true)
  for (const lines of [
    [], [current], [next], [current, current], [current, next, current], [current, next, 'shell_snapshot_v3 stable true'],
    [current.replace('false', 'true'), next], [current, next.replace('false', 'true')],
    [current, next.replace('false', 'true false')], [current, next.replace('false', 'false (default)')],
  ]) assert.equal(snapshotsDisabled(lines.join('\n')), false)
})

test('the application creates private settings once and rejects subsequent conflicts without rewriting them', (t) => {
  const { prepare, file, dir } = fixture(t)
  const verify = prepare()
  const before = lstatSync(file)
  assert.equal(before.mode & 0o777, 0o600)
  assert.equal(lstatSync(dir).mode & 0o777, 0o700)
  assert.equal(readFileSync(file, 'utf8'), '[features]\nshell_snapshot = false\n')
  prepare()()
  assert.equal(lstatSync(file).ino, before.ino)
  assert.equal(lstatSync(file).mtimeMs, before.mtimeMs)
  const conflict = '[features]\nshell_snapshot = true \n'
  writeFileSync(file, conflict)
  assert.throws(verify, { code: 'oa:error.conflict' })
  assert.throws(prepare, { code: 'oa:error.conflict' })
  assert.equal(readFileSync(file, 'utf8'), conflict)
})

test('a pre-existing profile is never adopted, even with matching content', (t) => {
  const { dir, file, prepare } = fixture(t)
  mkdirSync(dir, { mode: 0o700 })
  const original = '[features]\nshell_snapshot = false\n'
  writeFileSync(file, original, { mode: 0o600 })
  assert.throws(prepare)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal(lstatSync(join(dir, 'oa-owner'), { throwIfNoEntry: false }), undefined)
})

test('identity, directory and link checks reject unsafe paths before and after preparation', (t) => {
  const { data, home, other, prepare, dir, file } = fixture(t)
  assert.throws(() => prepareSettings(data, other), { code: 'oa:error.forbidden' })
  symlinkSync(other, dir)
  assert.throws(prepare, { code: 'oa:error.forbidden' })
  assert.equal(lstatSync(join(other, 'config.toml'), { throwIfNoEntry: false }), undefined)
  unlinkSync(dir)
  const verify = prepare()
  for (const path of [data, home, dir, file, join(dir, 'oa-owner')]) {
    const mode = lstatSync(path).mode & 0o777
    chmodSync(path, mode | 0o040)
    assert.throws(verify, { code: 'oa:error.forbidden' })
    assert.throws(prepare, { code: 'oa:error.forbidden' })
    chmodSync(path, mode)
  }
  const link = join(other, 'copy')
  linkSync(file, link)
  assert.throws(prepare, { code: 'oa:error.forbidden' })
  unlinkSync(link)
  renameSync(file, link)
  symlinkSync(link, file)
  assert.throws(verify)
  unlinkSync(file)
  assert.throws(prepare)
  renameSync(link, file)
  renameSync(dir, join(other, 'moved'))
  mkdirSync(dir, { mode: 0o700 })
  assert.throws(verify, { code: 'oa:error.forbidden' })
})

test('moving the intact profile into a replacement provider home invalidates its original check', (t) => {
  const { home, dir, other, prepare } = fixture(t)
  const verify = prepare()
  const previous = join(other, 'previous')
  renameSync(home, previous)
  mkdirSync(home, { mode: 0o700 })
  renameSync(join(previous, '.codex'), dir)
  assert.throws(verify, { code: 'oa:error.forbidden' })
})
