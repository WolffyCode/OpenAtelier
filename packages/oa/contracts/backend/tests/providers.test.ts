/** Deployment identity is independent of the adapter that emits a pending request. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  BackendError, matchesProvider, parseBootstrap, parseProviderSelections, supportsPermission,
  type AgentPermissionRequest,
} from '../src/index.ts'

const left = { id: 'example-left', family: 'claude', model: 'model-v1[1m]' } as const
const right = { id: 'example-right', family: 'codex', model: 'model-v2' } as const
const bootstrap = { instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: '/example' } }

test('provider selections and the wire summary share exact identity validation', () => {
  const entries = [left, right]
  assert.deepEqual(parseProviderSelections(entries), entries)
  const providers = entries.map(entry => ({ ...entry, available: true }))
  assert.deepEqual(parseBootstrap({ ...bootstrap, providers }).providers, providers)
  for (const invalid of [
    [left, { ...right, family: 'claude' }], [left, { ...right, id: left.id }],
    [left, { ...right, id: 'codex' }], [{ ...left, id: 'codex' }], [{ ...left, id: 'mock' }],
    [{ ...left, family: 'unknown' }], [{ ...left, model: null }], [{ ...left, model: 'm[1m' }],
    [{ ...left, id: 'Example' }], [{ ...left, id: 'constructor' }], [{ ...left, env: {} }],
  ]) {
    assert.throws(() => parseProviderSelections(invalid), BackendError)
    assert.throws(() => parseBootstrap({
      ...bootstrap, providers: invalid.map(entry => ({ ...entry, available: true })),
    }), BackendError)
  }
  assert.equal(matchesProvider(left, { provider: left.id, model: left.model }), true)
  assert.equal(matchesProvider(left, { provider: left.family, model: left.model }), false)
  assert.equal(matchesProvider(left, { provider: left.id, model: 'model-v1' }), false)
})

test('only the selected outer identity and matching native adapter allow simple commands', () => {
  const request: AgentPermissionRequest = {
    id: 'pending', provider: 'claude', kind: 'tool', name: 'Bash', input: { command: 'echo fixture' },
  }
  const codex = { ...request, provider: 'codex', name: 'CodexBash' }
  assert.equal(supportsPermission(left, left.id, request), true)
  assert.equal(supportsPermission(right, right.id, codex), true)
  assert.equal(supportsPermission(left, left.id, codex), false)
  assert.equal(supportsPermission(left, left.family, request), false)
  assert.equal(supportsPermission(left, right.id, request), false)
  assert.equal(supportsPermission(left, left.id, { ...request, provider: left.id }), false)
  const unsupported: Partial<AgentPermissionRequest>[] = [
    { name: 'AskUserQuestion' }, { kind: 'question' }, { kind: 'plan' }, { kind: 'mode' },
    { name: 'CodexMcpElicitation', provider: 'codex' }, { provider: 'codex' },
    { input: {} }, { input: { command: '  ' } }, { input: { ...request.input, questions: [] } },
    { input: { ...request.input, dangerouslyDisableSandbox: true } },
    { actions: [{ id: 'persist', label: 'Always allow', behavior: 'allow' }] },
  ]
  for (const fields of unsupported) assert.equal(supportsPermission(left, left.id, { ...request, ...fields }), false)
})
