import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError } from '@openatelier/contracts-backend'
import { parseProviderSelections } from '../src/providers.ts'

const left = { id: 'example-left', family: 'claude', model: 'model-v1[1m]' } as const
const right = { id: 'example-right', family: 'codex', model: 'model-v2' } as const

test('provider selection identities are checked in deployment configuration', () => {
  const entries = [left, right]
  assert.deepEqual(parseProviderSelections(entries), entries)
  for (const invalid of [
    [left, { ...right, family: 'claude' }], [left, { ...right, id: left.id }],
    [left, { ...right, id: 'codex' }], [{ ...left, id: 'codex' }], [{ ...left, id: 'mock' }],
    [{ ...left, family: 'unknown' }], [{ ...left, model: null }], [{ ...left, model: 'm[1m' }],
    [{ ...left, id: 'Example' }], [{ ...left, id: 'constructor' }], [{ ...left, env: {} }],
  ]) {
    assert.throws(() => parseProviderSelections(invalid), BackendError)
  }
})
