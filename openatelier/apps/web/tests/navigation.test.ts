/** Only a complete target may reopen an existing conversation. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { address, restore } from '../src/navigation.ts'

const target = { instanceId: 'host&1', workspaceId: 'a/b', agentId: '8c288dbd-e615-4d17-9efe-2e9ce7e438cb' }

test('only the native target belongs in history; an explicit draft differs from a closed view', () => {
  assert.equal(restore(''), null)
  assert.deepEqual(restore(address(null)), {})
  const url = address(target)
  assert.equal(url, '?oa:instance=host%261&oa:workspace=a%2Fb&oa:agent=' + target.agentId)
  assert.deepEqual(restore(url), { target })
  const unscoped = { instanceId: target.instanceId, agentId: target.agentId }
  assert.equal(address(unscoped), '?oa:instance=host%261&oa:agent=' + target.agentId)
  assert.deepEqual(restore(address(unscoped)), { target: unscoped })
})

test('partial, repeated and malformed destinations never fall back to a draft', () => {
  for (const query of ['?oa:agent=' + target.agentId, address(target) + '&oa:instance=other',
    address({ ...target, agentId: 'invalid' }), address({ ...target, workspaceId: '' }),
    address({ ...target, workspaceId: 'wrong workspace' }), address({ ...target, instanceId: 'a\nb' }), '?oa:chat&x=1', '?oa:instance=x&oa:agent=' + target.agentId + '&x=1']) {
    assert.equal(restore(query), null)
  }
})
