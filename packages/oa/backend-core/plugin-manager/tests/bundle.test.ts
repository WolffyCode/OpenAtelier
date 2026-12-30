import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { apiIds } from '@openatelier/contracts-plugin'
import { createPluginManager } from '../src/index.ts'
import { inspectBundle } from '../src/store.ts'

const id = 'oa:user.chosen'
const grants = ['oa:frontend.run', 'oa:backend.run']
const manifest = {
  id, name: 'chosen', version: '1', permissions: grants, apis: [], contributes: [], frontend: 'frontend.mjs', backend: 'backend.mjs',
}
const files = {
  'manifest.json': JSON.stringify(manifest, null, 2),
  'frontend.mjs': 'export function activate() {}',
  'backend.mjs': 'export default {}',
}

test('a selection is a closed file set with byte limits and no filesystem path semantics', () => {
  for (const input of [
    null, [], '/tmp', {}, { 'manifest.json': JSON.stringify(manifest) }, { ...files, 'frontend.mjs': '' },
    { ...files, 'backend.mjs': null }, { ...files, '../manifest.json': files['manifest.json'] },
    { ...files, 'other.js': 'export default {}' }, { ...files, path: '/tmp' }, { ...files, 'frontend.mjs': '\ud800' },
    { ...files, 'manifest.json': JSON.stringify({ ...manifest, frontend: '../frontend.mjs' }) },
    { ...files, 'manifest.json': JSON.stringify({ ...manifest, id: 'oa:core' }) },
    { ...files, 'manifest.json': JSON.stringify({ ...manifest, kind: 'official' }) },
    { ...files, 'manifest.json': files['manifest.json'].padEnd(32769) },
    { ...files, 'frontend.mjs': 'a'.repeat(262145) }, { ...files, 'backend.mjs': '字'.repeat(87382) },
    { ...files, 'manifest.json': JSON.stringify({ ...manifest, backend: undefined }) },
  ]) assert.throws(() => inspectBundle(input), { code: 'oa:error.invalid' })
  const exact = inspectBundle({
    'manifest.json': files['manifest.json'].padEnd(32768), 'frontend.mjs': 'a'.repeat(262144), 'backend.mjs': 'b'.repeat(262144),
  })
  assert.equal(exact.manifest.id, id)
})

test('inspection is read-only and an explicit commit rechecks bytes, revision, owner and grants', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-import-'))
  let launches = 0
  const owner = createPluginManager(root, [], async () => { launches++; throw new Error('unexpected') }, [])
  t.after(async () => {
    await owner.close()
    rmSync(root, { recursive: true, force: true })
  })
  await owner.start()
  const preview = owner.inspect(files)
  assert.equal(preview.state, 'available')
  assert.deepEqual(Object.keys(preview).sort(), ['digest', 'enabled', 'kind', 'manifest', 'priority', 'state'])
  const approval = { id, grants, digest: preview.digest }
  const denied = { code: 'oa:error.forbidden' }
  await assert.rejects(owner.manage(apiIds.install, approval, undefined, files), denied)
  await assert.rejects(owner.manage(apiIds.install, approval, 1, files), { code: 'oa:error.conflict' })
  await assert.rejects(owner.manage(apiIds.install, { ...approval, id: 'oa:user.forged' }, 0, files), denied)
  await assert.rejects(owner.manage(apiIds.install, { ...approval, grants: ['oa:frontend.run', 'oa:app.read'] }, 0, files), denied)
  for (const key of Object.keys(files) as (keyof typeof files)[]) {
    await assert.rejects(owner.manage(apiIds.install, approval, 0, { ...files, [key]: files[key] + ' ' }), denied)
  }
  assert.deepEqual(readdirSync(root), [])
  assert.equal(owner.catalog().revision, 0)
  await owner.manage(apiIds.install, approval, 0, files)
  const result = owner.catalog().plugins[1]!
  assert.equal(result.state, 'disabled')
  assert.equal(result.digest, preview.digest)
  assert.equal(owner.module(result.digest!), undefined)
  assert.equal(launches, 0)
  assert.deepEqual(readdirSync(root), ['oa-plugins-v1.json'])
  const installed = JSON.parse(readFileSync(join(root, 'oa-plugins-v1.json'), 'utf8'))
  assert.equal(installed.entries[0].files.frontend, files['frontend.mjs'])
  const dir = join(root, 'plugins', 'chosen')
  mkdirSync(dir, { mode: 0o700, recursive: true })
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body, { mode: 0o600 })
  await owner.manage(apiIds.uninstall, { id }, 1)
  assert.equal(owner.catalog(true).plugins[1]?.digest, preview.digest)
})

test('a broken source directory never blocks independent file selection', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-import-'))
  const owner = createPluginManager(root, [], async () => { throw new Error('unexpected') }, [])
  t.after(async () => {
    await owner.close()
    rmSync(root, { recursive: true, force: true })
  })
  await owner.start()
  assert.equal(owner.settingsCatalog().settingsIssue, undefined)
  writeFileSync(join(root, 'plugins'), 'unreadable', { mode: 0o600 })
  assert.equal(owner.settingsCatalog().settingsIssue, 'source')
  assert.throws(() => owner.catalog(true), { code: 'oa:error.forbidden' })
  const preview = owner.inspect(files)
  await owner.manage(apiIds.install, { id, grants, digest: preview.digest }, 0, files)
  const catalog = owner.settingsCatalog()
  assert.equal(catalog.settingsIssue, 'source')
  assert.equal(catalog.plugins[0]?.state, 'disabled')
  assert.equal(catalog.plugins[0]?.digest, preview.digest)
  assert.equal('settingsIssue' in owner.catalog(), false)
})

test('the newest declared local file dates only the package whose bytes still match', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-plugin-date-'))
  const owner = createPluginManager(root, [], async () => { throw new Error('unexpected') }, [])
  t.after(async () => {
    await owner.close()
    rmSync(root, { recursive:true, force:true })
  })
  const folder = join(root, 'plugins', 'chosen')
  mkdirSync(folder, { recursive:true, mode:0o700 })
  const date = new Date('2026-12-20T09:00:00.000Z')
  for (const [name, body] of Object.entries(files)) {
    const path = join(folder, name)
    writeFileSync(path, body, { mode:0o600 })
    utimesSync(path, date, name === 'frontend.mjs' ? date : new Date('2026-01-01T00:00:00Z'))
  }
  writeFileSync(join(folder, 'notes'), 'ignored')
  await owner.start()
  const current = () => owner.settingsCatalog().plugins.find(entry => entry.manifest.id === id)!
  const advertised = current()
  assert.equal(advertised.publishedAt, date.toISOString())
  assert.equal(advertised.downloads, undefined)
  assert.equal(advertised.digest, owner.inspect(files).digest)
  await owner.manage(apiIds.install, { id, grants, digest:advertised.digest }, 0)
  assert.equal(current().publishedAt, date.toISOString())
  const copy = current()
  writeFileSync(join(folder, 'frontend.mjs'), 'changed')
  assert.deepEqual(current(), copy)
  await owner.close()
  const restarted = createPluginManager(root, [], async () => { throw new Error('unexpected') }, [])
  t.after(() => restarted.close())
  await restarted.start()
  const restored = restarted.settingsCatalog().plugins[0]!
  assert.equal(restored.publishedAt, undefined)
  assert.equal(restored.digest, copy.digest)
  rmSync(folder, { recursive:true })
  assert.deepEqual(restarted.settingsCatalog().plugins[0], restored)
})
