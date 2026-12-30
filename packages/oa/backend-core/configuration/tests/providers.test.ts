import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError } from '@openatelier/contracts-backend'
import { parseProviderSelections } from '../src/providers.ts'

const left = { id: 'example-left', family: 'claude', model: 'model-v1[1m]' } as const
const right = { id: 'example-right', family: 'codex', model: 'model-v2' } as const

test('provider selection identities are checked in deployment configuration', () => {
  const entries = [left, right]
  assert.deepEqual(parseProviderSelections(entries), entries)
  const many = [left, { ...right, family: 'claude', model: null }, { id: 'codex', family: 'codex' }]
  assert.deepEqual(parseProviderSelections(many), many)
  assert.equal(parseProviderSelections(undefined), undefined)
  for (const invalid of [
    [], [left, { ...right, id: left.id }],
    [{ ...left, id: 'codex' }], [{ ...left, id: 'mock' }],
    [{ ...left, family: 'unknown' }], [{ ...left, model: 'bad\n' }],
    [{ ...left, id: 'Example' }], [{ ...left, id: 'constructor' }], [{ ...left, env: {} }],
  ]) {
    assert.throws(() => parseProviderSelections(invalid), BackendError)
  }
})
