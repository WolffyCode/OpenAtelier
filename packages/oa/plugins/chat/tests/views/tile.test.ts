import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatTile, childLink } from '../../src/client/views/index.ts'

test('only the same agent on the same host is mergeable, even after a workspace move', () => {
  const target = { workspaceId: 'w', agentId: 'a' }
  const hostId = 'h'
  assert.equal(chatTile.same({ hostId, target }, { hostId, target: { ...target } }), true)
  assert.equal(chatTile.same({}, {}), false)
  assert.equal(chatTile.same({ hostId, target }, { hostId, target: { ...target, workspaceId: 'different' } }), true)
  assert.equal(chatTile.same({ hostId, target }, { hostId, target: { ...target, agentId: 'different' } }), false)
  assert.equal(chatTile.same({ hostId, target }, { hostId: 'different', target }), false)
  assert.equal(childLink.rule, 'pin')
  assert.equal(childLink.accepts({ kind: 'oa:grid' }), false)
  assert.equal(childLink.accepts(chatTile), true)
})
