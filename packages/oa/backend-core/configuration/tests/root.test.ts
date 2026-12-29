import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { openDataRoot } from '../src/root.ts'

test('only new, empty or current private data roots can be used', (t) => {
  const home = realpathSync(mkdtempSync('/tmp/oa-root-'))
  t.after(() => rmSync(home, { recursive: true }))
  process.env.HOME = home
  delete process.env.OA_DATA_ROOT
  assert.throws(() => openDataRoot(), /OA_DATA_ROOT/)
  assert.deepEqual(readdirSync(home), [])
  process.env.OA_DATA_ROOT = 'relative'
  assert.throws(() => openDataRoot(), /绝对路径/)
  for (const name of ['new', 'empty']) {
    const root = join(home, name)
    if (name === 'empty') mkdirSync(root, { mode: 0o700 })
    process.env.OA_DATA_ROOT = root
    assert.equal(openDataRoot(), root)
    const marker = join(root, 'oa-root.json')
    assert.equal(statSync(root).mode & 0o777, 0o700)
    assert.equal(statSync(marker).mode & 0o777, 0o600)
    const body = readFileSync(marker, 'utf8')
    assert.deepEqual(JSON.parse(body), { formatVersion: 2, channel: 'alpha', createdBy: 'OpenAtelier v3' })
    assert.equal(openDataRoot(), root)
    assert.equal(readFileSync(marker, 'utf8'), body)
  }
  for (const [name, data] of Object.entries({
    old: '{"formatVersion":1,"channel":"alpha"}', beta: '{"formatVersion":2,"channel":"beta"}', corrupt: '{', unmarked: 'foreign',
  })) {
    const root = join(home, name)
    mkdirSync(root, { mode: 0o700 })
    const file = name === 'unmarked' ? 'other' : 'oa-root.json'
    writeFileSync(join(root, file), data)
    process.env.OA_DATA_ROOT = root
    assert.throws(() => openDataRoot(), (error: Error) => error.message.includes(root) && error.message.includes('OA_DATA_ROOT'))
    assert.deepEqual(readdirSync(root), [file])
    assert.equal(readFileSync(join(root, file), 'utf8'), data)
  }
})
