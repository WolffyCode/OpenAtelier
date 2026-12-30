/** The queue object of Paseo, shared by everyone who watches one conversation in one window. */
import { stubConfiguration } from './local.ts'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { methods, type QueueSnapshot } from '@openatelier/contracts-backend'
import type { PaseoConnection, PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'

const loading: QueueSnapshot = { status: 'loading', data: null, hasOlder: false, loadingOlder: false, error: null, pending: new Set() }
const config = stubConfiguration()
const settle = () => new Promise(resolve => setImmediate(resolve))

function fixture(t: TestContext) {
  const life = new AbortController()
  const connected = Promise.withResolvers<PaseoConnection>()
  const listeners = new Set<() => void>()
  const calls: string[] = []
  let current = loading
  const queue = {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      calls.push('subscribe')
      listeners.add(listener)
      return () => { calls.push('unsubscribe'); listeners.delete(listener) }
    },
    retry() { calls.push('retry'); push({ ...current, status: 'retrying', error: null }) },
  }
  function push(next: QueueSnapshot) {
    current = next
    for (const listener of [...listeners]) listener()
  }
  const client = { agentQueue(agentId: string) { calls.push('open ' + agentId); return queue } }
  const runtime: PaseoRuntime = { status: 'online', request: run => run(), async start() {}, async close() {}, connect: () => connected.promise }
  const bridge = bind(config, runtime)
  const owner = new AbortController()
  const backend = bridge.backend(owner.signal)
  t.after(bridge.close)
  return { backend, calls, push, life, listeners, connect() {
    connected.resolve({ observeCreation: assert.fail, client: client as unknown as PaseoConnection['client'],
      serverId: 's', workspace: () => assert.fail(), ended: life.signal })
  } }
}

test('nothing is shown before Paseo is there; then its snapshot is passed on as it is, and a retry reaches the same queue', async (t) => {
  const { backend, calls, push, connect } = fixture(t)
  const source = backend[methods.watchQueue]('agent')
  const seen: (QueueSnapshot | undefined)[] = []
  const stop = source.subscribe(() => seen.push(source.getSnapshot()), assert.fail)
  await settle()
  assert.equal(source.getSnapshot(), undefined)
  assert.deepEqual(calls, [])
  connect()
  await settle()
  assert.deepEqual(calls, ['open agent', 'subscribe'])
  assert.equal(seen[0], loading)
  const failed: QueueSnapshot = { ...loading, status: 'error', error: new Error('读不到') }
  push(failed)
  assert.equal(seen[1], failed)
  await backend[methods.retryQueue]('agent')
  assert.deepEqual(calls, ['open agent', 'subscribe', 'open agent', 'retry'])
  assert.equal(seen[2]?.status, 'retrying')
  stop()
  push(loading)
  assert.equal(calls.at(-1), 'unsubscribe')
  assert.equal(seen.length, 3)
})

test('a lost connection ends the stream with the original reason', async (t) => {
  const { backend, connect, life, listeners } = fixture(t)
  const failures: Error[] = []
  const stop = backend[methods.watchQueue]('agent').subscribe(() => {}, error => failures.push(error))
  connect()
  await settle()
  const reason = new Error('Paseo 停了')
  life.abort(reason)
  assert.deepEqual(failures, [reason])
  stop()
  assert.equal(listeners.size, 0)
})

test('a view that closes while Paseo starts never opens the queue', async (t) => {
  const { backend, connect, calls } = fixture(t)
  const stop = backend[methods.watchQueue]('agent').subscribe(assert.fail, assert.fail)
  stop()
  connect()
  await settle()
  assert.deepEqual(calls, [])
})
