import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginFeed, type PluginClient } from '@openatelier/contracts-backend'
import type { ApiDeclaration, Json, PluginRecord } from '@openatelier/contracts-plugin'
import { scopedApi } from '../src/registration.ts'

const permission = 'oa:sample.read'
const apis: ApiDeclaration[] = (['call', 'subscribe', 'duplex'] as const).map(type => ({
  type, permission, id: 'oa:sample.' + type, summary: type, input: { type: 'object' }, output: { type: 'string' },
}))
function harness(grants: string[]) {
  const record: PluginRecord = {
    manifest: { id: 'oa:user.counter', version: '1', name: 'Test', permissions: [permission], contributes: [], apis: [] },
    kind: 'user', enabled: true, state: 'active', priority: 0, grants,
  }
  const life = new AbortController()
  const calls: unknown[] = []
  function stream(name: string) {
    const feed = new PluginFeed<Json>(() => calls.push(name))
    return Object.assign(feed, { opened: Promise.resolve(), send(value: Json) { calls.push(value) } })
  }
  const client: PluginClient = {
    changes() { throw new Error() }, catalog() { throw new Error() },
    async invoke() { calls.push('call'); return null }, subscribe: () => stream('feed'), connect: () => stream('duplex'),
  }
  const api = scopedApi(record, life.signal, { client: () => client, apis: () => apis, report: () => assert.fail() })
  return { api, life, calls }
}

test('an idle subscription and duplex close synchronously with their view, exactly once', async () => {
  const { api, life, calls } = harness([permission])
  const source = api.subscribe('oa:sample.subscribe')
  const channel = api.connect('oa:sample.duplex')
  await channel.opened
  channel.send('first')
  life.abort()
  assert.deepEqual(calls, ['first', 'feed', 'duplex'])
  assert.throws(() => channel.send('late'), { code: 'oa:error.cancelled' })
  await Promise.all([source.release(), channel.release()])
  assert.deepEqual(calls, ['first', 'feed', 'duplex'])
})

test('grants and declaration type are required before touching any transport', async () => {
  for (const grants of [[], [permission]]) {
    const { api, calls } = harness(grants)
    const denied = { code: 'oa:error.forbidden' }
    await assert.rejects(api.invoke(grants.length ? 'oa:sample.duplex' : 'oa:sample.call', {}), denied)
    assert.throws(() => api.subscribe(grants.length ? 'oa:sample.call' : 'oa:sample.subscribe'), denied)
    assert.throws(() => api.connect(grants.length ? 'oa:sample.subscribe' : 'oa:sample.duplex'), denied)
    for (const id of ['oa:layout.load', 'oa:layout.save']) await assert.rejects(api.invoke(id, {}), denied)
    assert.deepEqual(calls, [])
  }
})
