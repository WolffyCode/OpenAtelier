/** Configured connections: only a key's name is in the configuration, and the key is read each time it is needed. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { Config } from '../src/index.ts'
import { type KeyStore, type SupplierConfig, suppliersOf } from '../src/suppliers.ts'

const relay: SupplierConfig = {
  id: 'relay', label: 'Relay', baseUrl: 'https://relay.example.invalid/api', credential: 'RELAY_KEY',
  models: [{ id: 'fast', label: 'Fast', strengths: [{ id: 'low', label: 'Low' }] }, { id: 'big', label: 'Big', description: 'Slow' }],
}

test('a connection offers its models and gives Claude Code the address and the key stored now', async () => {
  const stored = new Map([['RELAY_KEY', 'one']])
  const keys: KeyStore = {
    resolve: (name) => {
      const value = stored.get(name)
      return Promise.resolve(value === undefined ? undefined : { value })
    },
  }
  const [supplier] = suppliersOf([relay], keys)
  assert.ok(supplier)
  assert.deepEqual([supplier.id, supplier.label, supplier.defaultModelId, supplier.models], ['relay', 'Relay', 'fast', [
    { id: 'fast', label: 'Fast', description: '', strengths: [{ id: 'low', label: 'Low', description: '' }] },
    { id: 'big', label: 'Big', description: 'Slow', strengths: [] },
  ]])
  assert.deepEqual(await supplier.environment(), { ANTHROPIC_BASE_URL: relay.baseUrl, ANTHROPIC_AUTH_TOKEN: 'one' })
  stored.set('RELAY_KEY', 'two')
  assert.equal((await supplier.environment())?.['ANTHROPIC_AUTH_TOKEN'], 'two')
  stored.clear()
  assert.equal(await supplier.environment(), undefined)
})

test('a connection that could not be told apart, reached or used fails the load', () => {
  const keys: KeyStore = { resolve: () => Promise.resolve(undefined) }
  for (const configs of [[{ ...relay, id: 'official' }], [relay, relay], [{ ...relay, baseUrl: 'relay' }], [{ ...relay, models: [] }]]) {
    assert.throws(() => suppliersOf(configs, keys), TypeError)
  }
  assert.throws(() => suppliersOf([{ ...relay, credential: 'not a name' }], keys))
})

test('the configuration names each field a connection needs', () => {
  assert.deepEqual(Config({}), { suppliers: [] })
  assert.equal(Config({ suppliers: [relay] }).suppliers?.[0]?.credential, 'RELAY_KEY')
  const { credential: _credential, ...keyless } = relay
  assert.throws(() => Config({ suppliers: [keyless] } as never))
})
