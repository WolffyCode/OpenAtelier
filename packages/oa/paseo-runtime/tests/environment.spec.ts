/** Exercise only synthetic roots. No daemon or credential helper is loaded. */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { preparePaseoHome, supervisorEnvironment } from '../src/environment.ts'

const channel = 'alpha'
const marker = 'oa-root.json'
const record = JSON.stringify({ channel, formatVersion: 1, createdBy: 'fixture' })

function desktop(context: TestContext) {
  const { env, decoy } = isolation(context)
  const root = env.OA_DATA_ROOT
  writeFileSync(join(root, marker), record, { flag: 'wx', mode: 0o600 })
  return { root, decoy, home: env.PASEO_HOME }
}

test('creates and reopens a private channel home', (context) => {
  const { root, home } = desktop(context)
  assert.equal(preparePaseoHome(root, channel), home)
  assert.equal(statSync(home).mode & 0o777, 0o700)
  assert.equal(preparePaseoHome(root, channel), home)
})

test('rejects a different channel, permissive marker and permissive root before creating a home', (context) => {
  const { root, home } = desktop(context)
  assert.throws(() => preparePaseoHome(root, 'beta'), /identity/)
  writeFileSync(join(root, marker), 'null')
  assert.throws(() => preparePaseoHome(root, channel), /identity/)
  writeFileSync(join(root, marker), record)
  chmodSync(join(root, marker), 0o644)
  assert.throws(() => preparePaseoHome(root, channel), /Private/)
  chmodSync(join(root, marker), 0o600)
  chmodSync(root, 0o755)
  assert.throws(() => preparePaseoHome(root, channel), /Private/)
  assert.equal(existsSync(home), false)
})

test('refuses linked roots, markers and daemon homes without writing to the target', (context) => {
  const { root, decoy, home } = desktop(context)
  const alias = join(decoy, 'alias')
  symlinkSync(root, alias)
  assert.throws(() => preparePaseoHome(alias, channel), /canonical/)
  symlinkSync(join(root, marker), join(decoy, marker))
  assert.throws(() => preparePaseoHome(decoy, channel), /marker/)
  symlinkSync(decoy, home)
  assert.throws(() => preparePaseoHome(root, channel), /directory/)
  assert.deepEqual(readdirSync(decoy).sort(), ['alias', marker])
})

test('refuses a shared daemon directory', (context) => {
  const { root, home } = desktop(context)
  mkdirSync(home)
  chmodSync(home, 0o755)
  assert.throws(() => preparePaseoHome(root, channel), /Private/)
})

test('only the explicit supervisor executable controls Electron mode', (context) => {
  const { env } = isolation(context)
  const keep = { PATH: env.PATH, HOME: env.HOME, LANG: 'C', https_proxy: 'http://127.0.0.1:7897' }
  const input = Object.freeze({
    ...keep, PASEO_NODE_ENV: 'development', PASEO_OTHER: 'unrecognized', OA_SECRET: 'fixture',
    OPENATELIER_FLAG: 'fixture', NODE_OPTIONS: 'invalid', NODE_PATH: env.HOME,
    DSH_TOKEN: 'fixture', CLAUDE_CONFIG_DIR: 'fixture', ANTHROPIC_API_KEY: 'fixture',
    SSH_AUTH_SOCK: 'fixture', ELECTRON_RUN_AS_NODE: '1',
  })
  // Commands the user placed come before the ones the daemon would find.
  const expected = { ...keep, PATH: `${join(env.PASEO_HOME, 'oa-bin')}:${env.PATH}`, PASEO_HOME: env.PASEO_HOME }
  assert.deepEqual(supervisorEnvironment(input, env.PASEO_HOME, 'node'), expected)
  assert.deepEqual(supervisorEnvironment(input, env.PASEO_HOME, 'electron'), { ...expected, ELECTRON_RUN_AS_NODE: '1' })
  assert.throws(() => supervisorEnvironment(input, '', 'node'), /absolute/)
})
