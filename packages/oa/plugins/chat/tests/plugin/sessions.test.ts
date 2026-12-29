import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginConnection } from '@openatelier/frontend-plugin-kernel'
import { chatKey, Sessions } from '../../src/client/plugin/sessions.ts'

const target = { instanceId: 'local', workspaceId: 'work', agentId: 'original' }
const a = { kind: 'oa:chat', id: 'one', target } as const
const b = { ...a, id: 'two' }
const c = { ...b, id: 'three', target: { ...target, agentId: 'other' } }

test('two tabs share a native model, draft and lifetime while another agent is independent', () => {
  let count = 0
  const connection: PluginConnection = { add() { count++; return () => { count-- } }, reconnect() {} }
  const patches: string[][] = []
  const pool = new Sessions(connection, { close() {}, patch(ids) { patches.push([...ids]) }, status() {} })
  pool.reconcile([a, b, c])
  const original = pool.model(a)!
  assert.equal(pool.model(b), original)
  original.setDraft('one edit')
  assert.deepEqual(patches, [['one', 'two']])
  assert.equal(pool.model(b)?.getSnapshot().draft, 'one edit')
  assert.equal(pool.model(c)?.getSnapshot().draft, '')
  pool.reconcile([b, c])
  assert.equal(pool.model(b), original)
  original.setDraft('two edits')
  assert.deepEqual(patches[1], ['two'])
  pool.reconcile([c])
  assert.equal(pool.model(b), undefined)
  original.setDraft('ignored')
  assert.equal(patches.length, 2)
  pool.dispose()
  assert.equal(count, 0)
})

test('draft and native identities cannot alias across workspaces or instances', () => {
  assert.notEqual(chatKey(a), chatKey({ ...a, target: { ...target, instanceId: 'other' } }))
  assert.notEqual(chatKey(a), chatKey({ ...a, target: { ...target, workspaceId: 'other' } }))
  assert.notEqual(chatKey(a), chatKey({ id: chatKey(a) }))
  assert.notEqual(chatKey({ id: 'one' }), chatKey({ id: 'two' }))
})
