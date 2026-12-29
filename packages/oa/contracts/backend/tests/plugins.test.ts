import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pluginRequest, PluginFeed } from '../src/plugins.ts'

test('business frames reject extra authority and require an input', () => {
  const item = { type: 'oa:api.invoke', key: 'p1', id: 'oa:user.demo.read', input: { message: 'dsh:demo' } }
  assert.deepEqual(pluginRequest(item), item)
  for (const fields of [{ caller: 'oa:core' }, { id: 'legacy' }, { key: '' }, { input: undefined }]) {
    assert.throws(() => pluginRequest({ ...item, ...fields }), { code: 'oa:error.invalid' })
  }
})

test('subscriptions release once, including on excess backlog and early exit', async () => {
  let calls = 0
  const feed = new PluginFeed<number>(() => { calls++ })
  feed.push(1)
  for await (const value of feed) { assert.equal(value, 1); break }
  await feed.release()
  assert.equal(calls, 1)
  const ordered = new PluginFeed<number>(() => { calls++ })
  for (let i = 0; i < 129; i++) ordered.push(i)
  for (let i = 0; i < 129; i++) assert.deepEqual(await ordered.next(), { done: false, value: i })
  await ordered.release()
  const stalled = new PluginFeed<string>(() => { calls++ })
  stalled.push('x'.repeat(4 * 1024 * 1024))
  await assert.rejects(stalled.next(), { code: 'oa:error.overflow' })
  assert.equal(calls, 3)
})

test('only calls use the plugin request envelope and cannot supply permissions', () => {
  const frame = { type: 'oa:api.invoke', key: 'p1', id: 'oa:sample.read', pluginId: 'oa:user.demo', input: {} }
  assert.deepEqual(pluginRequest(frame), frame)
  assert.throws(() => pluginRequest({ ...frame, grants: ['oa:app.read'] }), { code: 'oa:error.invalid' })
  assert.throws(() => pluginRequest({ ...frame, type: 'oa:api.subscribe' }), { code: 'oa:error.invalid' })
})
