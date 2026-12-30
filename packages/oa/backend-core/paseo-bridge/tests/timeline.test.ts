/** Controlled native observations exercise delivery, ownership and teardown races. */
import { stubConfiguration } from './local.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, type SessionOutboundMessage, type TimelineSnapshot } from '@openatelier/contracts-backend'
import type { PaseoConnection, PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'

type Observation = ReturnType<PaseoConnection['client']['observeTimeline']>
type Observer = Parameters<Observation['subscribe']>[0]

function fixture() {
  const snapshot: TimelineSnapshot = { agentIds: ['a', 'b'], requestId: 'request', subscriptionId: 'native' }
  const events: string[] = []
  const observers: Observer[] = []
  const options = { cursors: { a: { epoch: 'epoch', seq: 1 } } }
  const life = new AbortController()
  const client: Pick<PaseoConnection['client'], 'observeTimeline'> = {
    observeTimeline(...args) {
      const number = observers.length
      events.push('observe' + number)
      assert.deepEqual(args, [snapshot.agentIds, options])
      assert.equal(args[1], options)
      return {
        subscriptionId: 'native', ready: Promise.resolve(snapshot),
        subscribe(observer) {
          observer.snapshot(snapshot)
          observers.push(observer)
          return () => events.push('unsubscribe' + number)
        },
        async release() { events.push('release' + number) },
      }
    },
  }
  const runtime: PaseoRuntime = {
    status: 'online', request: run => run(), async start() {}, async close() { events.push('close') },
    async connect() {
      return { observeCreation: assert.fail, client: client as PaseoConnection['client'],
        serverId: 'local', workspace: async () => ({ id: 'workspace', cwd: '/work' }), ended: life.signal }
    },
  }
  const bridge = bind(stubConfiguration(), runtime)
  const backend = bridge.backend(new AbortController().signal)
  const open = () => backend[methods.watch](snapshot.agentIds, options)
  const stream = open()
  const reader = stream[Symbol.asyncIterator]()
  const update: SessionOutboundMessage = {
    type: 'agent.timeline.replacement', payload: { subscriptionId: 'native', agentId: 'a', epoch: 'next' },
  }
  return { snapshot, stream, reader, events, update, observers, open, life, bridge }
}

test('an immediate release prevents a late observation from attaching', async () => {
  const { stream, reader, events, bridge } = fixture()
  await stream.release()
  assert.equal((await reader.next()).done, true)
  await bridge.close()
  assert.deepEqual(events, ['close'])
})

test('snapshot and update retain their native values, release wakes the pending read exactly once', async (t) => {
  const { stream, reader, events, snapshot, update, observers, bridge } = fixture()
  t.after(bridge.close)
  const first = await reader.next()
  const observer = observers[0]!
  observer.update(update)
  const second = await reader.next()
  assert.equal(first.value.kind, 'snapshot')
  assert.equal(first.value.value, snapshot)
  assert.equal(second.value.kind, 'update')
  assert.equal(second.value.value, update)
  const pending = reader.next()
  await Promise.all([stream.release(), stream.release()])
  observer.update(update)
  assert.equal((await pending).done, true)
  assert.deepEqual(events, ['observe0', 'unsubscribe0', 'release0'])
})

test('every native update, a replacement snapshot and the original error arrive in order without a bridge limit', async (t) => {
  const { reader, events, snapshot, update, observers, bridge } = fixture()
  t.after(bridge.close)
  assert.equal((await reader.next()).value.value, snapshot)
  const observer = observers[0]!
  const next = { ...snapshot, subscriptionId: 'new' }
  const updates: SessionOutboundMessage[] = [
    { type: 'agent.timeline.replacement', payload: { ...update.payload, agentId: 'other' } },
    { type: 'agent.timeline.replacement', payload: { ...update.payload, subscriptionId: 'foreign' } },
    { type: 'agent_stream', payload: { agentId: 'a', timestamp: '2026-01-01', event: { type: 'turn_started', provider: 'custom' } } },
    { type: 'fetch_agent_history_response', payload: { requestId: 'r', entries: [],
      pageInfo: { hasMore: false, nextCursor: null, prevCursor: null } } },
    { type: 'agent.timeline.replacement', payload: { ...update.payload, epoch: 'a'.repeat(9 * 1024 * 1024) } },
    ...Array.from({ length: 500 }, (_, index) => ({ ...update, payload: { ...update.payload, epoch: String(index) } })),
  ]
  observer.snapshot(next)
  for (const item of updates) observer.update(item)
  const failure = Object.assign(new Error('native failure'), { code: 'DAEMON_REQUEST_TIMEOUT' })
  observer.error!(failure)
  const replacement = (await reader.next()).value
  assert.equal(replacement.kind, 'snapshot')
  assert.equal(replacement.value, next)
  for (const expected of updates) {
    const item = (await reader.next()).value
    assert.equal(item.kind, 'update')
    assert.equal(item.value, expected)
  }
  await assert.rejects(reader.next(), reason => reason === failure)
  assert.deepEqual(events, ['observe0', 'unsubscribe0', 'release0'])
})

test('one owner releasing does not close another; shutdown drains all remaining handles before the runtime', async () => {
  const { reader, events, snapshot, update, observers, bridge, stream, open } = fixture()
  assert.equal((await reader.next()).value.value, snapshot)
  const second = open()[Symbol.asyncIterator]()
  assert.equal((await second.next()).value.value, snapshot)
  await stream.release()
  assert.deepEqual(events, ['observe0', 'observe1', 'unsubscribe0', 'release0'])
  observers[1]!.update(update)
  assert.equal((await second.next()).value.value, update)
  const pending = second.next()
  await Promise.all([bridge.close(), bridge.close()])
  assert.deepEqual(events, ['observe0', 'observe1', 'unsubscribe0', 'release0', 'unsubscribe1', 'release1', 'close'])
  assert.equal((await pending).done, true)
})

test('disconnect wakes the waiting reader with the original reason and disposes its native observer', async (t) => {
  const { life, bridge, reader, events } = fixture()
  t.after(bridge.close)
  await reader.next()
  const pending = reader.next()
  const reason = Object.assign(new Error('connection lost'), { code: 'DAEMON_CONNECTION_LOST' })
  life.abort(reason)
  await assert.rejects(pending, error => error === reason)
  assert.deepEqual(events, ['observe0', 'unsubscribe0', 'release0'])
})

test('a second reader cannot claim or release the first reader’s live handle', async (t) => {
  const { stream, reader, observers, bridge, events, update } = fixture()
  t.after(bridge.close)
  await reader.next()
  await assert.rejects(async () => stream[Symbol.asyncIterator]().next(), { code: 'oa:error.conflict' })
  observers[0]!.update(update)
  assert.equal((await reader.next()).value.value, update)
  assert.deepEqual(events, ['observe0'])
  await reader.return!()
  assert.deepEqual(events, ['observe0', 'unsubscribe0', 'release0'])
})
