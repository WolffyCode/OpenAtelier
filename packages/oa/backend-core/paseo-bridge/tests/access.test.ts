import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capabilities, methods } from '@openatelier/contracts-backend'
import type { PaseoConnection, PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'

const config = { dataRoot: '/data', workspacePath: '/work', providers: [], environment: { HOME: '/home', PATH: '/bin' } }
function connected(client: Partial<PaseoConnection['client']>, life = new AbortController()): PaseoConnection {
  return { client: client as PaseoConnection['client'], serverId: 'local', workspaceId: 'workspace', ended: life.signal }
}
function runtime(connect: PaseoRuntime['connect']): PaseoRuntime {
  return { connect, status: 'connecting', async close() {} }
}

test('native timeout, connection and ordinary errors retain the original object on reads and writes', async (t) => {
  const timeout = Object.assign(new Error('native timeout'), { code: 'DAEMON_REQUEST_TIMEOUT', detail: { attempt: 1 } })
  const lost = Object.assign(new Error('native loss'), { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
  for (const failure of [timeout, lost, new Error('provider refused')]) {
    const reject = async () => { throw failure }
    const bridge = bind(config, runtime(async () => connected({ fetchAgentHistory: reject, sendAgentMessage: reject })))
    t.after(bridge.close)
    await assert.rejects(bridge.backend[methods.history](), reason => reason === failure)
    await assert.rejects(bridge.backend[methods.send]('agent', 'text'), reason => reason === failure)
  }
})

test('every pass row receives its positional arguments and returns the native value without preflight calls', async (t) => {
  const calls: unknown[][] = []
  const reply = { native: true }
  const client = Object.fromEntries(Object.values(capabilities).filter(row => row.kind === 'pass').map(row =>
    [row.method, async function (this: unknown, ...args: unknown[]) {
      assert.equal(this, client)
      calls.push([row.method, ...args])
      return reply
    }]))
  const bridge = bind(config, runtime(async () => connected(client)))
  t.after(bridge.close)
  for (const row of Object.values(capabilities)) {
    if (row.kind !== 'pass') continue
    const args = Array.from({ length: row.max }, (_, index) => ({ index, nested: ['original', null] }))
    const method = bridge.backend[row.id]
    assert.equal(await Reflect.apply(method, bridge.backend, args), reply)
    assert.deepEqual(calls, [[row.method, ...args]])
    args.forEach((value, i) => assert.equal(calls[0]?.[i + 1], value))
    calls.length = 0
  }
})

test('binding does not wait for startup, calls wait for a real connection and a failed start can be retried', async (t) => {
  const startup = Promise.withResolvers<PaseoConnection>()
  let calls = 0
  const bridge = bind(config, runtime(async () => ++calls === 1 ? startup.promise : connected({})))
  t.after(bridge.close)
  assert.equal(calls, 1)
  let settled = false
  const boot = bridge.backend[methods.bootstrap]().finally(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  const failure = Object.assign(new Error('no native service'), { code: 'START_FAILED', source: 'runtime' })
  startup.reject(failure)
  await assert.rejects(boot, reason => reason === failure)
  assert.deepEqual(await bridge.backend[methods.bootstrap](), {
    status: 'oa:ready', instanceId: 'local', workspace: { id: 'workspace', cwd: '/work' },
  })
  assert.equal(calls, 2)
})

test('a disconnected call settles even when the native operation never returns and is never replayed', { timeout: 2000 }, async (t) => {
  const life = new AbortController()
  const started = Promise.withResolvers<void>()
  let calls = 0
  const connection = connected({ sendAgentMessage: async () => {
    calls++
    started.resolve()
    return new Promise(() => {})
  } }, life)
  const bridge = bind(config, runtime(async () => connection))
  t.after(bridge.close)
  const pending = bridge.backend[methods.send]('id', 'text')
  await started.promise
  const failure = Object.assign(new Error('connection lost'), { code: 'DAEMON_CONNECTION_LOST', serverId: 'local' })
  life.abort(failure)
  await assert.rejects(pending, (reason) => {
    assert.equal(reason, failure)
    assert.equal(reason.code, 'DAEMON_CONNECTION_LOST')
    assert.equal(reason.message, 'connection lost')
    assert.equal(reason.serverId, 'local')
    return true
  })
  assert.equal(calls, 1)
})

test('shutdown cancels both kinds of wait before the service is ready and closes the owner once', async () => {
  let closed = 0
  const startup = Promise.withResolvers<PaseoConnection>()
  const bridge = bind(config, { ...runtime(() => startup.promise), async close() { closed++ } })
  const stream = bridge.backend[methods.watch](['first'])
  const read = stream[Symbol.asyncIterator]().next()
  const pending = assert.rejects(bridge.backend[methods.history](), { code: 'oa:error.offline' })
  await Promise.all([bridge.close(), bridge.close(), pending])
  assert.deepEqual(await read, { done: true, value: undefined })
  assert.equal(closed, 1)
  startup.resolve(connected({}))
  await assert.rejects(bridge.backend[methods.bootstrap](), { code: 'oa:error.offline' })
})

test('one cancelled observation cannot abort another caller waiting for the same startup', async (t) => {
  const startup = Promise.withResolvers<PaseoConnection>()
  const bridge = bind(config, runtime(() => startup.promise))
  t.after(bridge.close)
  const stream = bridge.backend[methods.watch](['one'])
  const pending = bridge.backend[methods.bootstrap]()
  await stream.release()
  startup.resolve(connected({}))
  assert.deepEqual(await pending, { instanceId: 'local', status: 'oa:ready', workspace: { id: 'workspace', cwd: '/work' } })
})

test('bootstrap exposes the actual failure on every failed attempt without returning a synthetic status', async (t) => {
  const errors = [new Error('first attempt'), new Error('second attempt')]
  let call = 0
  const bridge = bind(config, runtime(async () => { throw errors[call++] }))
  t.after(bridge.close)
  await new Promise(resolve => setImmediate(resolve))
  for (const error of errors) await assert.rejects(bridge.backend[methods.bootstrap](), failure => failure === error)
  assert.equal(call, 2)
})
