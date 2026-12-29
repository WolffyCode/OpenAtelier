import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatTile, childLink } from '../../src/client/views/index.ts'

test('only the same agent in the same instance is mergeable, even after a workspace move', () => {
  const target = { instanceId: 'i', workspaceId: 'w', agentId: 'a' }
  assert.equal(chatTile.same({ target }, { target: { ...target } }), true)
  assert.equal(chatTile.same({}, {}), false)
  assert.equal(chatTile.same({ target }, { target: { ...target, workspaceId: 'different' } }), true)
  for (const key of ['agentId', 'instanceId']) {
    assert.equal(chatTile.same({ target }, { target: { ...target, [key]: 'different' } }), false)
  }
  assert.equal(childLink.rule, 'pin')
  assert.equal(childLink.accepts({ kind: 'oa:grid' }), false)
  assert.equal(childLink.accepts(chatTile), true)
})
