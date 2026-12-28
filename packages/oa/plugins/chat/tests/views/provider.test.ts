import assert from 'node:assert/strict'
import test from 'node:test'
import type { Bootstrap } from '@openatelier/contracts-backend'
import { providerDisplay, providerName } from '../../src/client/views/composer.ts'

const bootstrap: Bootstrap = {
  instanceId: 'test', status: 'oa:ready', workspace: { id: 'lab', cwd: '/lab' },
  providers: [
    { id: 'codex-example', family: 'claude', model: 'alpha-v2[long]', available: true },
    { id: 'codex-example-b', family: 'codex', model: 'beta/3.1', available: true },
  ],
}

test('catalog keys select exactly one family and keep the configured model verbatim', () => {
  const draft = { bootstrap, agent: null, provider: 'codex-example' }
  assert.deepEqual(providerDisplay(draft), { id: 'codex-example', family: 'claude', model: 'alpha-v2[long]' })
  assert.equal(providerName(bootstrap.providers[0]!), 'codex-example (claude)')
  assert.deepEqual(providerDisplay({ ...draft, provider: 'codex-example-b' }),
    { id: 'codex-example-b', family: 'codex', model: 'beta/3.1' })
  for (const provider of ['codex', 'codex-exam', null]) {
    assert.equal(providerDisplay({ ...draft, provider }), undefined)
  }
  assert.equal(providerDisplay({ ...draft, agent: { provider: 'codex-example-b', model: 'beta/3.1' } }), undefined)
})

test('a native selection can have no known model until the agent reports one', () => {
  const catalog: Bootstrap = { ...bootstrap, providers: [{ id: 'codex', family: 'codex', model: null, available: true }] }
  const draft = { bootstrap: catalog, agent: null, provider: 'codex' }
  assert.equal(providerDisplay(draft)?.model, null)
  assert.equal(providerName(catalog.providers[0]!), 'codex')
  assert.equal(providerDisplay({ ...draft, agent: { provider: 'codex', model: 'runner[fast]' } })?.model, 'runner[fast]')
})
