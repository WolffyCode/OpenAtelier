/** Native updates and acknowledgements keep their independent lifetimes. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, publicError, timelineFrame } from '../src/index.ts'
import type { EndFrame, ResultFrame, TimelineSnapshot, TimelineUpdate } from '../src/index.ts'

const agentId = 'a24a4e08-cad8-4a80-b61a-c913cde4fecb'
const snapshot: TimelineSnapshot = { requestId: 'req', subscriptionId: 'native', agentIds: [agentId] }
const update: TimelineUpdate = {
  type: 'agent_stream',
  payload: {
    agentId, subscriptionId: 'native', timestamp: '2026-01-01T00:00:00Z',
    event: { type: 'turn_failed', provider: 'codex', turnId: 'turn', error: 'dsh:demo oa:demo' },
  },
}

test('native snapshot, unsequenced failures, rewinds and replacements retain their identifiers and payloads', () => {
  const first = timelineFrame('outer', agentId, { kind: 'oa:snapshot', value: snapshot })
  assert.equal(first.item.value, snapshot)
  assert.equal(first.subscriptionId, 'outer')
  assert.equal(snapshot.subscriptionId, 'native')
  const updates: TimelineUpdate[] = [
    update,
    { type: 'agent.timeline.replacement', payload: { agentId, epoch: 'e2' } },
    { type: 'agent.timeline.rewind', payload: { agentId, epoch: 'e2', seq: 8, retireFromSeq: 6 } },
  ]
  for (const value of updates) {
    const original = structuredClone(value)
    const frame = timelineFrame('outer', agentId, { kind: 'oa:update', value })
    assert.equal(frame.item.value, value)
    assert.deepEqual(JSON.parse(JSON.stringify(frame)), {
      type: 'oa:stream.item', subscriptionId: 'outer', item: { kind: 'oa:update', value: original },
    })
  }
})

test('reject foreign updates and mixed snapshots without leaking a partial result', () => {
  assert.throws(() => timelineFrame('outer', 'another', { kind: 'oa:update', value: update }), BackendError)
  for (const value of [
    { ...snapshot, agentIds: [agentId, 'another'] }, { ...snapshot, agentIds: [] },
    { ...snapshot, timelines: { another: 'current' as const } },
  ]) assert.throws(() => timelineFrame('outer', agentId, { kind: 'oa:snapshot', value }), BackendError)
})

test('only explicit public errors are forwarded, including cancellation and indeterminate writes', () => {
  for (const error of [new Error('private'), { code: 'oa:error.rejected', message: 'private' }, 'private']) {
    assert.deepEqual(publicError(error), { code: 'oa:error.internal', message: 'Internal service error' })
  }
  for (const code of ['oa:error.cancelled', 'oa:error.unconfirmed', 'oa:error.rejected', 'oa:error.offline'] as const) {
    assert.deepEqual(publicError(new BackendError(code, 'public')), { code, message: 'public' })
  }
  const receipt: ResultFrame = { type: 'oa:result', requestId: 'cancel', ok: true, value: null }
  const end: EndFrame = { type: 'oa:stream.end', subscriptionId: 'outer' }
  assert.deepEqual(JSON.parse(JSON.stringify(receipt)), receipt)
  assert.deepEqual(JSON.parse(JSON.stringify(end)), end)
})
