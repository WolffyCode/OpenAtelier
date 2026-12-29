import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatTile, childLink } from '../../src/client/views/index.ts'

test('only a native target in the same workspace of the same instance is mergeable', () => {
  const target = { instanceId: 'i', workspaceId: 'w', agentId: 'a' }
  assert.equal(chatTile.same({ target }, { target: { ...target } }), true)
  assert.equal(chatTile.same({}, {}), false)
  for (const key of Object.keys(target)) {
    assert.equal(chatTile.same({ target }, { target: { ...target, [key]: 'different' } }), false)
  }
  assert.equal(childLink.rule, 'pin')
  assert.equal(childLink.accepts({ kind: 'oa:grid' }), false)
  assert.equal(childLink.accepts(chatTile), true)
})
