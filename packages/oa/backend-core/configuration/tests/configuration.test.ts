/** Only trusted deployment paths can reach provider startup. */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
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
  return { workspacePath, executablePath: '/usr/bin', providers: [{ id: 'claude', family: 'claude', model: null }] }
}

test('the public summary contains no launch environment or data directory', (t) => {
  const options = fixture(t)
  const { config } = readConfiguration(options)
  assert.deepEqual(config.environment, { HOME: join(process.env.OA_DATA_ROOT!, 'home'), PATH: realpathSync('/usr/bin') })
  assert.deepEqual(summarize(config, 'server', 'workspace', new Set()), {
    status: 'oa:ready', instanceId: 'server', workspace: { id: 'workspace', cwd: options.workspacePath },
    providers: [{ id: 'claude', family: 'claude', model: null, available: false }],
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
    { workspacePath: join(valid.workspacePath, 'missing') },
  ]) assert.throws(() => readConfiguration({ ...valid, ...override }), { code: 'oa:error.invalid' })
})

test('rejects shared data, overlapping directories and a linked provider home', (t) => {
  const options = fixture(t)
  const forbidden = { code: 'oa:error.forbidden' }
  assert.throws(() => readConfiguration({ ...options, workspacePath: process.env.OA_DATA_ROOT! }), forbidden)
  chmodSync(process.env.OA_DATA_ROOT!, 0o755)
  assert.throws(() => readConfiguration(options), forbidden)
  chmodSync(process.env.OA_DATA_ROOT!, 0o700)
  symlinkSync(options.workspacePath, join(process.env.OA_DATA_ROOT!, 'home'))
  assert.throws(() => readConfiguration(options), forbidden)
})
