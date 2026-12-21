/** Configured connections: each has a Codex home that names its endpoint, and its key is only ever in memory. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'
import { parse } from 'smol-toml'
import { apply, Config } from '../src/index.ts'
import { type KeyStore, type SupplierConfig, suppliersOf } from '../src/suppliers.ts'

const relay: SupplierConfig = {
  id: 'relay', label: 'Relay', baseUrl: 'https://relay.example.invalid/v1', credential: 'RELAY_KEY',
  models: [{ id: 'fast', label: 'Fast', strengths: [{ id: 'low', label: 'Low' }] }, { id: 'big', label: 'Big', description: 'Slow' }],
}
let homes: string

beforeEach(() => { homes = realpathSync(mkdtempSync(join(tmpdir(), 'oa-codex-homes-'))) })
afterEach(() => { rmSync(homes, { recursive: true, force: true }) })

test('a connection gets a Codex home naming its endpoint, and Codex gets the key stored now', async () => {
  const stored = new Map([['RELAY_KEY', 'one']])
  const keys: KeyStore = {
    resolve: (name) => {
      const value = stored.get(name)
      return Promise.resolve(value === undefined ? undefined : { value })
    },
  }
  const [supplier] = suppliersOf([relay], homes, keys)
  assert.ok(supplier)
  assert.deepEqual([supplier.id, supplier.label, supplier.defaultModelId, supplier.models], ['relay', 'Relay', 'fast', [
    { id: 'fast', label: 'Fast', description: '', strengths: [{ id: 'low', label: 'Low', description: '' }] },
    { id: 'big', label: 'Big', description: 'Slow', strengths: [] },
  ]])
  const home = join(homes, 'relay')
  const file = join(home, 'config.toml')
  assert.deepEqual(JSON.parse(JSON.stringify(parse(readFileSync(file, 'utf8')))), {
    model_provider: 'openatelier',
    model_providers: { openatelier: { name: 'Relay', base_url: relay.baseUrl, env_key: 'OPENATELIER_SUPPLIER_KEY', wire_api: 'responses' } },
    features: { shell_snapshot: false },
    shell_environment_policy: { exclude: ['OPENATELIER_SUPPLIER_KEY'] },
  })
  assert.deepEqual([statSync(home).mode & 0o777, statSync(file).mode & 0o777], [0o700, 0o600])
  assert.deepEqual(await supplier.environment(), { CODEX_HOME: home, OPENATELIER_SUPPLIER_KEY: 'one' })
  stored.set('RELAY_KEY', 'two')
  assert.equal((await supplier.environment())?.['OPENATELIER_SUPPLIER_KEY'], 'two')
  assert.ok(!readFileSync(file, 'utf8').includes('two'))
  stored.clear()
  assert.equal(await supplier.environment(), undefined)
})

test('a connection that could not be told apart, placed, reached or used fails the load', () => {
  const keys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  for (const configs of [
    [{ ...relay, id: 'official' }], [relay, relay], [{ ...relay, id: '../up' }], [{ ...relay, baseUrl: 'relay' }], [{ ...relay, models: [] }],
    [{ ...relay, baseUrl: 'http://relay.example.invalid/v1' }],
  ]) {
    assert.throws(() => suppliersOf(configs, homes, keys), TypeError, JSON.stringify(configs.map(({ id }) => id)))
  }
  assert.throws(() => suppliersOf([{ ...relay, credential: 'not a name' }], homes, keys))
  // The key goes in the clear only to this machine.
  for (const local of ['http://127.0.0.1:8080/v1', 'http://localhost:8080/v1', 'http://[::1]:8080/v1']) {
    assert.equal(suppliersOf([{ ...relay, id: 'local', baseUrl: local }], homes, keys).length, 1, local)
  }
})

test('the configuration names each field a connection needs, and connections need a place for their homes', () => {
  assert.deepEqual(Config({}), { suppliers: [] })
  const { credential: _credential, ...keyless } = relay
  assert.throws(() => Config({ suppliers: [keyless] } as never))
  const host = { oaPaseoAgents: { register: () => () => {} }, credentials: { resolve: () => Promise.resolve(undefined) }, effect: () => {} }
  const root = process.env.OA_DATA_ROOT
  delete process.env.OA_DATA_ROOT
  try {
    assert.throws(() => { apply(host, Config({ suppliers: [relay] })) }, TypeError)
    apply(host, Config({ suppliers: [relay], homesDirectory: homes }))
    assert.ok(statSync(join(homes, 'relay', 'config.toml')).isFile())
  } finally {
    if (root !== undefined) process.env.OA_DATA_ROOT = root
  }
})
