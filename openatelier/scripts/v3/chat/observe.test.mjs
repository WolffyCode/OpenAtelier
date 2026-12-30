import assert from 'node:assert/strict'
import { test } from 'node:test'
import { install } from './observe.mjs'

test('队列只接变化回调，探针不改变监听者、读取次数和取消订阅', () => {
  install()
  const probe = globalThis.__oaCheck
  const method = 'oa:queue.watch'
  const records = probe.records = []
  const snapshot = { data: { items: [] }, status: 'ready' }
  let notifications = 0
  let reads = 0
  const changed = () => notifications++
  const off = () => {}
  const store = {
    subscribe(listener) {
      assert.equal(listener, changed)
      listener()
      return off
    },
    getSnapshot() { reads++; return snapshot },
  }
  const client = probe.client({ agentQueue: () => store })
  for (const selected of [false, true]) {
    probe.methods = new Set(selected ? [method] : ['oa:timeline.watch'])
    const queue = probe.dispatch({ method, subscriptionId: 'q' }, () => client.agentQueue('agent'))
    if (!selected) assert.equal(queue, store)
    assert.equal(queue.subscribe(changed), off)
    assert.equal(queue.getSnapshot(), snapshot)
    assert.equal(records.length, Number(selected))
  }
  assert.equal(notifications, 2)
  assert.equal(reads, 2)
  assert.deepEqual(records[0].events, [{ kind: 'snapshot', value: snapshot }])
})
