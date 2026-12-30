/** Only a complete target may reopen an existing conversation. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { address, restore } from '../src/navigation.ts'

const hostId = 'host&1'
const target = { workspaceId: 'a/b', agentId: '8c288dbd-e615-4d17-9efe-2e9ce7e438cb' }

test('only the host and the native target belong in history; an explicit draft differs from a closed view', () => {
  assert.equal(restore(''), null)
  assert.deepEqual(restore(address({ hostId })), {})
  const url = address({ hostId, target })
  assert.equal(url, '?oa:host=host%261&oa:workspace=a%2Fb&oa:agent=' + target.agentId)
  assert.deepEqual(restore(url), { hostId, target })
  const unscoped = { agentId: target.agentId }
  assert.equal(address({ hostId, target: unscoped }), '?oa:host=host%261&oa:agent=' + target.agentId)
  assert.deepEqual(restore(address({ hostId, target: unscoped })), { hostId, target: unscoped })
})

test('partial, repeated and malformed destinations never fall back to a draft', () => {
  const change = (fields: object) => address({ hostId, target: { ...target, ...fields } })
  for (const query of ['?oa:agent=' + target.agentId, address({ hostId, target }) + '&oa:host=other',
    change({ agentId: 'invalid' }), change({ workspaceId: '' }), change({ workspaceId: 'wrong workspace' }),
    address({ hostId: 'a\nb', target }), '?oa:chat&x=1', '?oa:host=x&oa:agent=' + target.agentId + '&x=1']) {
    assert.equal(restore(query), null)
  }
})
