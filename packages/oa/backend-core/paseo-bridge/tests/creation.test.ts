import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { methods, type CreationQuery } from '@openatelier/contracts-backend'
import { readConfiguration } from '@openatelier/backend-core-configuration'
import { createPaseoRuntime } from '@openatelier/paseo-service-runtime'
import { fixture, instrument, layoutBackend, localHost, setup } from './local.ts'

test('核对创建只读原回执，取消真正释放，换连接还查得到', async (t) => {
  const { config } = readConfiguration(fixture(t))
  const runtime = createPaseoRuntime({ ...config, host: localHost(config.dataRoot) })
  const bridge = instrument(config, runtime)
  try {
    const backend = { ...bridge.backend(new AbortController().signal), ...layoutBackend(bridge.dataRoot) }
    const input = await setup(t, backend)
    const { client } = await bridge.connection()
    const events: string[] = []
    const ids = new Set<string>()
    const off = client.subscribeRawMessages((message) => {
      const { type } = message
      if (type !== 'creation.subscribe.response' && type !== 'subscription.release.response') return
      ids.add(message.payload.requestId)
      events.push(type)
    })
    const read = async (query: CreationQuery) => {
      const stream = backend[methods.watchCreation](query)
      try {
        const item = await stream[Symbol.asyncIterator]().next()
        assert.ok(!item.done)
        return item.value.value
      } finally { await stream.release() }
    }
    const query = { kind: 'agent' as const, idempotencyKey: input.idempotencyKey }
    assert.equal(await read(query), null)
    assert.deepEqual((await backend[methods.history]()).entries, [])
    const created = await backend[methods.create](input)
    const stream = backend[methods.watchCreation](query)
    const reader = stream[Symbol.asyncIterator]()
    const initial = await reader.next()
    assert.ok(!initial.done)
    assert.equal(initial.value.value?.agent?.id, created.id)
    await client.close()
    const again = await reader.next()
    assert.ok(!again.done)
    assert.equal(again.value.value?.agent?.id, created.id)
    await stream.release()
    assert.deepEqual(events, ['creation.subscribe.response', 'subscription.release.response', 'creation.subscribe.response'])
    assert.equal(ids.size, events.length)
    for (const id of ids) assert.match(id, /^oa:creation:/)
    off()
    const workspace = { kind: 'workspace' as const, idempotencyKey: randomUUID() }
    const result = await backend[methods.createWorkspace]({
      source: { kind: 'managed_directory' }, idempotencyKey: workspace.idempotencyKey,
      agent: { provider: 'codex', initialPrompt: '在新目录发', clientMessageId: randomUUID() },
    })
    assert.ok(result.agent)
    const snapshot = await read(workspace)
    assert.equal(snapshot?.phase, 'completed')
    assert.equal(snapshot?.agent?.id, result.agent.id)
    assert.equal(await read({ ...workspace, kind: 'agent' }), null)
  } finally { await bridge.close() }
})
