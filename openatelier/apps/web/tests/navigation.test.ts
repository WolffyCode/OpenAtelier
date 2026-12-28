/** Only a complete target may reopen an existing conversation. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { address, restore } from '../src/navigation.ts'

const target = { instanceId: 'host&1', workspaceId: 'a/b', agentId: '8c288dbd-e615-4d17-9efe-2e9ce7e438cb' }

test('new and closed are distinct, and an in-flight ID is confined to tab history', () => {
  assert.equal(restore('', null), null)
  assert.deepEqual(restore(address(null), null), {})
  const url = address(target)
  const state = { 'oa:pending': 'in-flight', draft: 'private' }
  assert.deepEqual(restore(url, state), { target, pendingMessageId: 'in-flight' })
  assert.deepEqual(restore(url, null), { target })
  assert.equal(url.includes('in-flight'), false)
  assert.deepEqual(restore(url, { 'oa:pending': 'bad identifier' }), { target })
})

test('partial, repeated and malformed destinations never fall back to a draft', () => {
  for (const query of ['?oa:agent=' + target.agentId, address(target) + '&oa:instance=other',
    address({ ...target, agentId: 'invalid' }), address({ ...target, workspaceId: '' }),
    address({ ...target, workspaceId: 'wrong workspace' }), address({ ...target, instanceId: 'a\nb' }), '?oa:chat&x=1']) {
    assert.equal(restore(query, null), null)
  }
})
