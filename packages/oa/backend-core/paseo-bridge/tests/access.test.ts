import { stubConfiguration } from './local.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { capabilities, methods } from '@openatelier/contracts-backend'
import type { PaseoConnection, PaseoRuntime } from '@openatelier/paseo-service-runtime'
import { bind } from '../src/bridge.ts'

const config = stubConfiguration()
function connected(client: Partial<PaseoConnection['client']>, life = new AbortController()): PaseoConnection {
  return { observeCreation: assert.fail, client: client as PaseoConnection['client'],
    serverId: 'local', workspace: async () => ({ id: 'workspace', cwd: '/work' }), ended: life.signal }
}
function runtime(connect: PaseoRuntime['connect']): PaseoRuntime {
  return { connect, async start() {}, status: 'connecting', request: run => run(), async close() {} }
}

test('native timeout, connection and ordinary errors retain the original object on reads and writes', async (t) => {
  const timeout = Object.assign(new Error('native timeout'), { code: 'DAEMON_REQUEST_TIMEOUT', detail: { attempt: 1 } })
  const lost = Object.assign(new Error('native loss'), { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })
  for (const failure of [timeout, lost, new Error('provider refused')]) {
    const reject = async () => { throw failure }
    const bridge = bind(config, runtime(async () => connected({ fetchAgentHistory: reject, sendAgentMessage: reject })))
    const backend = bridge.backend(new AbortController().signal)
    t.after(bridge.close)
    await assert.rejects(backend[methods.history](), reason => reason === failure)
    await assert.rejects(backend[methods.send]('agent', 'text'), reason => reason === failure)
  }
})

test('every pass row receives its positional arguments and returns the native value without preflight calls', async (t) => {
  const calls: unknown[][] = []
  const reply = { native: true }
  const queue = { retry() {
    assert.equal(this, queue)
    calls[0]!.push('retry')
    return reply
  } }
  const client = Object.fromEntries(Object.values(capabilities).filter(row => row.kind === 'pass').map(row =>
    [row.method, function (this: unknown, ...args: unknown[]) {
      assert.equal(this, client)
      calls.push([row.method, ...args])
      return row.method === 'agentQueue' ? queue : Promise.resolve(reply)
    }]))
  const bridge = bind(config, runtime(async () => connected(client)))
  const backend = bridge.backend(new AbortController().signal)
  t.after(bridge.close)
  for (const row of Object.values(capabilities)) {
    if (row.kind !== 'pass') continue
    const args = Array.from({ length: row.max }, (_, index) => ({ index, nested: ['original', null] }))
    const method = backend[row.id]
    assert.equal(await Reflect.apply(method, backend, args), reply)
    assert.deepEqual(calls, [[row.method, ...args, ...('act' in row ? [row.act] : [])]])
    args.forEach((value, i) => assert.equal(calls[0]?.[i + 1], value))
    calls.length = 0
  }
})

test('a window sends its files over the connection of its other calls', async (t) => {
  const used: string[] = []
  const owners = new Map<AbortSignal | undefined, PaseoConnection>()
  const bridge = bind(config, runtime(async (_signal, owner) => {
    const name = 'window ' + (owners.size + 1)
    const known = owners.get(owner) ?? connected({
      fetchAgentHistory: async () => { used.push(name); return {} as never },
      uploadFile: async () => { used.push(name); return {} as never },
    })
    owners.set(owner, known)
    return known
  }))
  t.after(bridge.close)
  for (const window of [new AbortController().signal, new AbortController().signal]) {
    await bridge.backend(window)[methods.history]()
    await bridge.files(window).upload({ fileName: 'a.ts', mimeType: 'text/plain', bytes: new Uint8Array() })
  }
  assert.deepEqual(used, ['window 1', 'window 1', 'window 2', 'window 2'])
})

test('binding does not wait for startup, calls wait for a real connection and a failed start can be retried', async (t) => {
  const startup = Promise.withResolvers<PaseoConnection>()
  let calls = 0
  const bridge = bind(config, {
    ...runtime(async () => { calls++; return connected({}) }),
    async start() { calls++; await startup.promise },
  })
  const backend = bridge.backend(new AbortController().signal)
  t.after(bridge.close)
  assert.equal(calls, 1)
  let settled = false
  const boot = backend[methods.bootstrap]().finally(() => { settled = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(settled, false)
  const failure = Object.assign(new Error('no native service'), { code: 'START_FAILED', source: 'runtime' })
  startup.reject(failure)
  await assert.rejects(boot, reason => reason === failure)
  assert.deepEqual(await backend[methods.bootstrap](), {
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
  const backend = bridge.backend(new AbortController().signal)
  t.after(bridge.close)
  const pending = backend[methods.send]('id', 'text')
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
  const backend = bridge.backend(new AbortController().signal)
  const stream = backend[methods.watch](['first'])
  const read = stream[Symbol.asyncIterator]().next()
  const pending = assert.rejects(backend[methods.history](), { code: 'oa:error.offline' })
  await Promise.all([bridge.close(), bridge.close(), pending])
  assert.deepEqual(await read, { done: true, value: undefined })
  assert.equal(closed, 1)
  startup.resolve(connected({}))
  await assert.rejects(backend[methods.bootstrap](), { code: 'oa:error.offline' })
})

test('one cancelled observation cannot abort another caller waiting for the same startup', async (t) => {
  const startup = Promise.withResolvers<PaseoConnection>()
  const bridge = bind(config, runtime(() => startup.promise))
  const backend = bridge.backend(new AbortController().signal)
  t.after(bridge.close)
  const stream = backend[methods.watch](['one'])
  const pending = backend[methods.bootstrap]()
  await stream.release()
  startup.resolve(connected({}))
  assert.deepEqual(await pending, { instanceId: 'local', status: 'oa:ready', workspace: { id: 'workspace', cwd: '/work' } })
})

test('bootstrap exposes the actual failure on every failed attempt without returning a synthetic status', async (t) => {
  const errors = [new Error('first attempt'), new Error('second attempt')]
  let call = 0
  const bridge = bind(config, runtime(async () => { throw errors[call++] }))
  const backend = bridge.backend(new AbortController().signal)
  t.after(bridge.close)
  await new Promise(resolve => setImmediate(resolve))
  for (const error of errors) await assert.rejects(backend[methods.bootstrap](), failure => failure === error)
  assert.equal(call, 2)
})

test('leaving during startup drains both submitted calls before retiring the client', async (t) => {
  const start = Promise.withResolvers<void>()
  const replies = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
  const accepted: string[] = []
  const page = new AbortController()
  let link: AbortSignal | undefined
  const native = connected({ sendAgentMessage: async (_, body) => {
    accepted.push(body)
    await replies[body === 'first' ? 0 : 1].promise
    return { deliveryStatus: 'queued' }
  } })
  const bridge = bind(config, {
    ...runtime(async (_, owner) => {
      assert.ok(owner)
      if (link) assert.equal(owner, link)
      link = owner
      return native
    }),
    start: () => start.promise,
  })
  t.after(bridge.close)
  const backend = bridge.backend(page.signal)
  const first = backend[methods.send]('agent', 'first')
  const second = backend[methods.send]('agent', 'second')
  page.abort()
  start.resolve()
  await t.waitFor(() => assert.deepEqual(accepted, ['first', 'second']))
  assert.ok(link)
  assert.equal(link.aborted, false)
  replies[1].resolve()
  assert.deepEqual(await second, { deliveryStatus: 'queued' })
  assert.equal(link.aborted, false)
  replies[0].resolve()
  assert.deepEqual(await first, { deliveryStatus: 'queued' })
  assert.equal(link.aborted, true)
  assert.deepEqual(accepted, ['first', 'second'])
})

test('刷新时若同键创建还在等服务，核对不能先返回空；别的键照常查询', async (t) => {
  const started = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<never>()
  const observed: string[] = []
  const link = connected({ async createAgent() { started.resolve(); return pending.promise } })
  const bridge = bind(config, runtime(async () => ({ ...link, observeCreation: (_, key) => ({
    subscribe(listener) {
      observed.push(key)
      listener.snapshot(null)
      return () => {}
    },
    async release() {},
  }) })))
  t.after(bridge.close)
  const owner = new AbortController()
  const create = bridge.backend(owner.signal)[methods.create]({ provider: 'codex', idempotencyKey: 'sending' })
  await started.promise
  owner.abort()
  const page = bridge.backend(new AbortController().signal)
  const wait = page[methods.watchCreation]({ kind: 'agent', idempotencyKey: 'sending' })
  const next = wait[Symbol.asyncIterator]().next()
  const other = page[methods.watchCreation]({ kind: 'agent', idempotencyKey: 'another' })
  await other[Symbol.asyncIterator]().next()
  assert.deepEqual(observed, ['another'])
  pending.reject(new Error('not admitted'))
  await assert.rejects(create, /not admitted/)
  assert.deepEqual(await next, { done: false, value: { kind: 'snapshot', value: null } })
  assert.deepEqual(observed, ['another', 'sending'])
  await Promise.all([wait.release(), other.release()])
})
