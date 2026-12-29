import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCatalog } from '@openatelier/contracts-plugin'
import { parseManagementCatalog } from '../src/management.ts'

test('only settings accepts the closed set of management diagnostics', () => {
  const base = { revision: 0, plugins: [], apis: [], preferences: {} }
  assert.deepEqual(parseManagementCatalog(base), base)
  for (const settingsIssue of ['source', 'registry'] as const) {
    const message = { ...base, settingsIssue }
    assert.deepEqual(parseManagementCatalog(message), message)
    assert.throws(() => parseCatalog(message))
  }
  for (const extra of [{ settingsIssue: 'unknown' }, { settingsIssue: null }, { settingsIssue: 'source', path: 'secret' }]) {
    assert.throws(() => parseManagementCatalog(JSON.parse(JSON.stringify({ ...base, ...extra }))))
  }
})
