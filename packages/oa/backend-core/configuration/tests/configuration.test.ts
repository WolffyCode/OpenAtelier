/** Only trusted deployment paths can reach provider startup. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { readConfiguration, summarize } from '../src/index.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-config-'))
  t.after(() => rmSync(root, { recursive: true }))
  const dataRoot = join(root, 'data')
  const workspacePath = join(root, 'workspace')
  for (const path of [dataRoot, workspacePath]) mkdirSync(path, { mode: 0o700 })
  process.env.OA_DATA_ROOT = dataRoot
  return { workspacePath, providers: [{ id: 'claude', family: 'claude', model: null }] }
}

test('the public summary contains no launch environment or data directory', (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  assert.equal(existsSync(join(config.dataRoot, 'home')), false)
  assert.equal(Object.hasOwn(config, 'environment'), false)
  assert.deepEqual(summarize('server', { id: 'workspace', cwd: config.workspacePath }), {
    status: 'oa:ready', instanceId: 'server', workspace: { id: 'workspace', cwd: options.workspacePath },
  })
})

test('rejects options outside the local launch policy', (t) => {
  const valid = fixture(t)
  for (const override of [
    { providers: [] }, { providers: [...valid.providers, ...valid.providers] },
    { providers: [{ id: 'custom', model: null }] }, { providers: [{ id: 'codex', family: 'codex', model: 'bad\nname' }] },
    { providers: [{ ...valid.providers[0], command: 'untrusted' }] },
    { providers: [{ ...valid.providers[0], modeId: 'full-access' }] },
    { environment: { HOME: valid.workspacePath } }, { workspacePath: '.' },
    { executablePath: '/bin:' }, { executablePath: '.:/bin' },
    { workspacePath: '/' }, { workspacePath: '/tmp/..' }, { workspacePath: '/bad\0name' },
  ]) assert.throws(() => readConfiguration({ ...valid, ...override }), { code: 'oa:error.invalid' })
})

test('rejects shared data and overlapping directories without touching an old private home', (t) => {
  const options = fixture(t)
  const forbidden = { code: 'oa:error.forbidden' }
  assert.throws(() => readConfiguration({ ...options, workspacePath: process.env.OA_DATA_ROOT! }), forbidden)
  chmodSync(process.env.OA_DATA_ROOT!, 0o755)
  assert.throws(() => readConfiguration(options), forbidden)
  chmodSync(process.env.OA_DATA_ROOT!, 0o700)
  symlinkSync(options.workspacePath, join(process.env.OA_DATA_ROOT!, 'home'))
  assert.throws(() => readConfiguration(options), forbidden)
  assert.equal(existsSync(join(options.workspacePath, '.codex')), false)
})

test('startup keeps an unavailable default path, without opening it or creating a replacement', (t) => {
  const options = fixture(t)
  const path = options.workspacePath
  const moved = path + '-moved'
  renameSync(path, moved)
  const read = () => readConfiguration(options).config.workspacePath
  assert.equal(read(), path)
  assert.equal(existsSync(path), false)
  symlinkSync(moved, path)
  assert.equal(read(), path)
  rmSync(path)
  symlinkSync(moved + '/absent', path)
  assert.equal(read(), path)
  rmSync(path)
  writeFileSync(path, 'ordinary file')
  assert.equal(read(), path)
  rmSync(path)
  renameSync(moved, path)
  chmodSync(path, 0)
  try { assert.equal(read(), path) } finally { chmodSync(path, 0o700) }
  assert.equal(read(), path)
})

test('a missing descendant of either spelling of the data root stays forbidden', (t) => {
  const options = fixture(t)
  const root = process.env.OA_DATA_ROOT!
  const link = root + '-parent'
  symlinkSync(join(root, '..'), link)
  process.env.OA_DATA_ROOT = join(link, 'data')
  for (const path of [root, process.env.OA_DATA_ROOT]) {
    const workspacePath = path + '/missing/../private'
    assert.throws(() => readConfiguration({ ...options, workspacePath }), { code: 'oa:error.forbidden' })
    assert.equal(existsSync(join(path, 'private')), false)
  }
})
