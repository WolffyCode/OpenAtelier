/** A controlled native observer exercises delivery and teardown races. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TimelineSnapshot, TimelineUpdate } from '@openatelier/contracts-backend'
import type { PaseoConnection } from '@openatelier/paseo-service-runtime'
import { watch } from '../src/timeline.ts'

type Observation = ReturnType<PaseoConnection['client']['observeTimeline']>
type Observer = Parameters<Observation['subscribe']>[0]

function fixture() {
  const snapshot: TimelineSnapshot = { agentIds: ['a'], requestId: 'request', subscriptionId: 'native' }
  const subscribed = Promise.withResolvers<Observer>()
  const events: string[] = []
  const observation: Observation = {
    subscriptionId: 'native',
    ready: Promise.resolve(snapshot),
    subscribe(observer) {
      observer.snapshot(snapshot)
      subscribed.resolve(observer)
      return () => events.push('unsubscribe')
    },
    async release() { events.push('release') },
  }
  const options = { cursors: { a: { epoch: 'epoch', seq: 1 } } }
  const signal = new AbortController().signal
  const stream = watch({
    workspacePath: '/workspace', dataRoot: '/data', providers: [], environment: { HOME: '/home', PATH: '/bin' },
  }, 'a', options, async () => ({
    provider: { id: 'example-agent', family: 'codex', model: 'example' },
    connection: {
      workspaceId: 'workspace', ended: signal,
      client: {
        observeTimeline(ids, received) {
          events.push('observe')
          assert.deepEqual(ids, ['a'])
          assert.equal(received, options)
          return observation
        },
      },
    },
  }), () => events.push('dispose'))
  const reader = stream[Symbol.asyncIterator]()
  const update: TimelineUpdate = {
    type: 'agent.timeline.replacement', payload: { subscriptionId: 'native', agentId: 'a', epoch: 'next' },
  }
  return { snapshot, stream, reader, events, update, subscribed: subscribed.promise }
}

test('an immediate release prevents a late observation from attaching', async () => {
  const { stream, reader, events } = fixture()
  await stream.release()
  assert.ok((await reader.next()).done)
  assert.deepEqual(events, ['dispose'])
})

test('snapshot and update retain their native values, release wakes the pending read exactly once', async () => {
  const { stream, reader, events, snapshot, update, subscribed } = fixture()
  const observer = await subscribed
  observer.update(update)
  const first = await reader.next()
  const second = await reader.next()
  assert.equal(first.value.value, snapshot)
  assert.equal(second.value.value, update)
  const pending = reader.next()
  await Promise.all([stream.release(), stream.release()])
  observer.update(update)
  assert.ok((await pending).done)
  assert.deepEqual(events, ['observe', 'unsubscribe', 'release', 'dispose'])
})

test('wrong agent, foreign subscription, backlog and native errors terminate only their observation', async () => {
  for (const fault of ['agent', 'subscription', 'provider', 'overflow', 'error']) {
    const { reader, events, update, subscribed } = fixture()
    const observer = await subscribed
    let code = 'oa:error.forbidden'
    if (fault === 'overflow') {
      code = 'oa:error.overflow'
      for (let index = 0; index < 129; index++) observer.update(update)
    } else if (fault === 'provider') {
      observer.update({
        type: 'agent_stream',
        payload: { agentId: 'a', timestamp: '2026-01-01', event: { type: 'turn_started', provider: 'codex' } },
      })
    } else if (fault === 'error') {
      code = 'oa:error.rejected'
      observer.error?.(new Error('private-data'))
    } else {
      const override = fault === 'agent' ? { agentId: 'b' } : { subscriptionId: 'foreign' }
      observer.update({ type: 'agent.timeline.replacement', payload: { ...update.payload, ...override } })
    }
    await assert.rejects(reader.next(), { code })
    assert.deepEqual(events, ['observe', 'unsubscribe', 'release', 'dispose'])
  }
})
