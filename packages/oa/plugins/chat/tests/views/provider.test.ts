import assert from 'node:assert/strict'
import test from 'node:test'
import { createChatModel } from '../../src/client/model/index.ts'
import { providerDisplay, providerName } from '../../src/client/views/pickers/provider.ts'
import { agent, providers } from '../model/fixtures.ts'

const entries = [
  { provider: 'codex-example', label: 'Claude example', model: 'alpha-v2[long]' },
  { provider: 'codex-example-b', label: 'Codex example', model: 'beta/3.1' },
].map(({ provider, label, model }) => ({ provider, label, enabled: true, status: 'ready' as const,
  models: [{ id: model, label: model, provider }] }))
const initial = createChatModel().getSnapshot()
function draft(provider?: string) {
  return { ...initial, choices: { ...initial.choices, providers: { ...providers, entries }, draft: provider ? { provider } : {} } }
}

test('catalog keys select the exact native label and default model without inferring an adapter', () => {
  assert.deepEqual(providerDisplay(draft('codex-example')),
    { provider: 'codex-example', name: 'Claude example', model: 'alpha-v2[long]' })
  assert.equal(providerName(entries[0]!), 'Claude example')
  const second = { provider: 'codex-example-b', name: 'Codex example', model: 'beta/3.1' }
  assert.deepEqual(providerDisplay(draft(second.provider)), second)
  for (const provider of ['codex', 'codex-exam']) {
    assert.deepEqual(providerDisplay(draft(provider)), { provider, name: provider, model: null })
  }
  assert.equal(providerDisplay(draft())?.provider, 'codex-example')
  assert.equal(providerDisplay(initial), undefined)
  assert.deepEqual(providerDisplay({ ...draft('codex-example'), session: { ...initial.session,
    agent: { ...agent, provider: second.provider, model: second.model } } }), second)
})

test('a native selection can have no known model until the agent reports one', () => {
  const state = draft('codex')
  assert.equal(providerDisplay(state)?.model, null)
  assert.equal(providerName(providers.entries[0]!), 'codex')
  assert.equal(providerDisplay({ ...state, session: { ...state.session, agent: { ...agent, model: 'runner[fast]' } } })?.model,
    'runner[fast]')
})
