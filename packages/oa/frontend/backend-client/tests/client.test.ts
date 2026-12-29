/** Controlled browser callbacks for delivery order, handshakes and reader pressure. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { methods, protocol, type ClientFrame, type TimelineItem } from '@openatelier/contracts-backend'
import { connectBackend } from '../src/index.ts'

const agentId = '253d3033-5284-4058-9d5a-c42abeae831e'
const hello = { type: 'oa:hello', protocol }
const item: TimelineItem = { kind: 'snapshot', value: { requestId: 'ready', subscriptionId: 'native', agentIds: [agentId] } }

async function dial(t: TestContext) {
  const opened = Promise.withResolvers<Socket>()
  class Socket extends EventTarget {
    static OPEN = 1
    readyState = 1
    bufferedAmount = 0
    sent: ClientFrame[] = []
    constructor() {
      super()
      opened.resolve(this)
    }
    send(value: string) {
      this.sent.push(JSON.parse(value))
    }
    close() {
      this.readyState = 3
    }
    receive(value: unknown) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }))
    }
  }
  const location = new URL('http://127.0.0.1:1234/')
  const mock = { location, WebSocket: Socket, fetch: async () => new Response(null, { status: 204 }) }
  for (const [key, value] of Object.entries(mock)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const connecting = connectBackend()
  const socket = await opened.promise
  socket.dispatchEvent(new Event('open'))
  assert.deepEqual(socket.sent, [hello])
  return { socket, connecting }
}

async function setup(t: TestContext) {
  const { socket, connecting } = await dial(t)
  socket.receive(hello)
  const session = await connecting
  t.after(() => session.close())
  return { ...session, socket }
}

test('the browser rejects a different protocol before exposing a backend', async (t) => {
  const { socket, connecting } = await dial(t)
  socket.receive({ ...hello, protocol: 'dsh:1' })
  await assert.rejects(connecting, { code: 'oa:error.invalid' })
  assert.equal(socket.readyState, 3)
})

test('out-of-order replies retain their request, and invalid arguments reject only their request', async (t) => {
  const { socket, backend } = await setup(t)
  const invalid = backend[methods.send](agentId, '   ', { messageId: 'bad' })
  assert.deepEqual(socket.sent[1], {
    type: 'oa:call', requestId: '1', method: methods.send, args: [agentId, '   ', { messageId: 'bad' }],
  })
  socket.receive({ type: 'oa:result', requestId: '1', ok: false, error: { name: 'Error', code: 'oa:error.invalid', message: 'Invalid request' } })
  await assert.rejects(invalid, { code: 'oa:error.invalid' })
  const first = backend[methods.send](agentId, 'one', { messageId: 'm1' })
  const second = backend[methods.send](agentId, 'two', { messageId: 'm2' })
  assert.equal(socket.sent.length, 4)
  for (const frame of socket.sent.slice(2).reverse()) {
    assert.ok(frame.type === 'oa:call' && frame.method === methods.send)
    socket.receive({ type: 'oa:result', ok: true, requestId: frame.requestId, value: frame.args[2] })
  }
  assert.deepEqual(await Promise.all([first, second]), [{ messageId: 'm1' }, { messageId: 'm2' }])
})

test('a malformed acknowledgement envelope ends all outstanding operations', async (t) => {
  const { socket, backend, ended } = await setup(t)
  const write = backend[methods.cancel](agentId)
  const read = backend[methods.get]({ agentId })
  const watch = backend[methods.watch]([agentId])[Symbol.asyncIterator]().next()
  socket.receive({ type: 'oa:result', requestId: '1', ok: true, value: {}, unexpected: true })
  await assert.rejects(write, { code: 'oa:error.invalid' })
  await assert.rejects(read, { code: 'oa:error.invalid' })
  await assert.rejects(watch, { code: 'oa:error.invalid' })
  assert.equal(ended.aborted, true)
})

test('an ordered watch has no count or byte cap and release ignores late delivery', async (t) => {
  const { socket, backend, ended } = await setup(t)
  const stalled = backend[methods.watch]([agentId])
  const active = backend[methods.watch]([agentId])
  const frame = { type: 'oa:stream.item', subscriptionId: '1', item }
  const items = Array.from({ length: 300 }, (_, seq) => ({ kind: 'update', value: { seq, text: 'x'.repeat(16_384) } }))
  socket.receive(frame)
  for (const entry of items) socket.receive({ ...frame, item: entry })
  assert.equal(socket.sent.length, 3)
  const reader = stalled[Symbol.asyncIterator]()
  assert.deepEqual(await reader.next(), { done: false, value: item })
  for (const value of items) assert.deepEqual(await reader.next(), { done: false, value })
  await stalled.release()
  socket.receive(frame)
  assert.deepEqual(await reader.next(), { done: true, value: undefined })
  await stalled.release()
  assert.deepEqual(socket.sent.slice(3), [{ type: 'oa:stream.close', subscriptionId: '1' }])
  socket.receive({ ...frame, subscriptionId: '2' })
  socket.receive({ type: 'oa:stream.end', subscriptionId: '2' })
  const iterator = active[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), { done: false, value: item })
  assert.equal((await iterator.next()).done, true)
  assert.equal(ended.aborted, false)
})

test('release settles outstanding iteration immediately without waiting for server traffic', async (t) => {
  const { socket, backend } = await setup(t)
  const watch = backend[methods.watch]([agentId], undefined)
  const iterator = watch[Symbol.asyncIterator]()
  const pending = iterator.next()
  await watch.release()
  socket.receive({ type: 'oa:stream.item', subscriptionId: '1', item })
  assert.equal((await pending).done, true)
  assert.equal((await iterator.next()).done, true)
  assert.deepEqual(socket.sent.slice(2), [{ type: 'oa:stream.close', subscriptionId: '1' }])
})

test('a healthy connection keeps slow calls past 60 seconds without replay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { socket, backend, plugins, ended } = await setup(t)
  const pending = backend[methods.send](agentId, 'once', { messageId: 'one' })
  const history = plugins.invoke(methods.history)
  for (let i = 0; i < 7; i++) {
    t.mock.timers.tick(10_000)
    assert.deepEqual(socket.sent.at(-1), { type: 'oa:ping' })
    socket.receive({ type: 'oa:pong' })
  }
  assert.equal(ended.aborted, false)
  assert.equal(socket.sent.length, 10)
  socket.receive({ type: 'oa:result', requestId: '1', ok: true, value: { messageId: 'one' } })
  socket.receive({ type: 'oa:api.result', key: 'p1', value: { entries: [] } })
  assert.deepEqual(await pending, { messageId: 'one' })
  assert.deepEqual(await history, { entries: [] })
})

test('releasing a duplex before opening needs no waiting consumer and preserves its cancellation', async (t) => {
  const { plugins, socket } = await setup(t)
  const port = plugins.connect('oa:sample.duplex', {}, 'oa:user.listener')
  await port.release()
  await new Promise<void>(resolve => setImmediate(resolve))
  await assert.rejects(port.opened, { code: 'oa:error.cancelled' })
  assert.deepEqual(socket.sent.slice(1), [
    { type: 'oa:stream.open', subscriptionId: '1', method: 'oa:sample.duplex', pluginId: 'oa:user.listener', args: [{}] },
    { type: 'oa:stream.close', subscriptionId: '1' },
  ])
})

test('a slow duplex reader receives every item before the remote error', async (t) => {
  const { plugins, socket } = await setup(t)
  const port = plugins.connect('oa:sample.duplex', {}, 'oa:user.listener')
  const subscriptionId = '1'
  socket.receive({ type: 'oa:stream.opened', subscriptionId })
  await port.opened
  const error = { name: 'Error', code: 'oa:error.forbidden', message: 'Access revoked' }
  const received: unknown[] = []
  const reading = assert.rejects(async () => {
    for await (const value of port) {
      received.push(value)
      await delay(20)
    }
  }, error)
  for (const item of [1, 2, 3]) socket.receive({ type: 'oa:stream.item', subscriptionId, item })
  socket.receive({ type: 'oa:stream.end', subscriptionId, error })
  await reading
  assert.deepEqual(received, [1, 2, 3])
})

test('direct plugin calls keep positional nulls and undefined receipts and reject argument gaps locally', async (t) => {
  const { socket, plugins } = await setup(t)
  const first = plugins.invoke(methods.history)
  const second = plugins.invoke(methods.send, ['agent', null, undefined], 'oa:user.test')
  assert.deepEqual(socket.sent.slice(1), [
    { type: 'oa:api.invoke', id: methods.history, key: 'p1', input: [] },
    { type: 'oa:api.invoke', id: methods.send, key: 'p2', input: ['agent', null], pluginId: 'oa:user.test' },
  ])
  socket.receive({ type: 'oa:api.result', key: 'p1', value: { entries: [], constructor: 1 } })
  socket.receive({ type: 'oa:api.result', key: 'p2' })
  assert.deepEqual(await first, { entries: [], constructor: 1 })
  assert.equal(await second, undefined)
  await assert.rejects(plugins.invoke(methods.send, ['a', undefined, {}]), { code: 'oa:error.invalid', message: /undefined/ })
  assert.equal(socket.sent.length, 3)
})

test('a plugin watch preserves snapshot and updates without feed acknowledgements', async (t) => {
  const { socket, plugins } = await setup(t)
  const watch = plugins.subscribe(methods.watch, [[agentId], undefined], 'oa:user.example')
  assert.deepEqual(socket.sent[1], {
    type: 'oa:stream.open', subscriptionId: '1', method: methods.watch, args: [[agentId]], pluginId: 'oa:user.example',
  })
  const items = [item, ...Array.from({ length: 300 }, (_, seq) => ({ kind: 'update', value: { seq } }))]
  for (const entry of items) socket.receive({ type: 'oa:stream.item', subscriptionId: '1', item: entry })
  const reader = watch[Symbol.asyncIterator]()
  for (const value of items) assert.deepEqual(await reader.next(), { done: false, value })
  assert.equal(socket.sent.length, 2)
  await watch.release()
  assert.deepEqual(socket.sent.slice(2), [{ type: 'oa:stream.close', subscriptionId: '1' }])
})

test('two silent probes end a connection without replaying any outstanding operations', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { socket, plugins, backend, ended } = await setup(t)
  const pending = [backend[methods.history](), plugins.invoke(methods.history), backend[methods.send](agentId, 'test')]
  for (let index = 0; index < 2; index++) {
    t.mock.timers.tick(10_000)
    assert.deepEqual(socket.sent.at(-1), { type: 'oa:ping' })
    assert.equal(ended.aborted, false)
    t.mock.timers.tick(15_000)
  }
  assert.equal(ended.aborted, true)
  for (const reply of pending) await assert.rejects(reply, { code: 'oa:error.disconnected', outcome: 'unknown' })
  assert.equal(socket.sent.length, 6)
})

test('large frames and buffered browser writes do not impose a second 8 MiB transport limit', async (t) => {
  const { backend, socket, ended } = await setup(t)
  const body = 'a'.repeat(9 * 1024 * 1024)
  const first = backend[methods.send](agentId, body)
  socket.bufferedAmount = body.length
  const second = backend[methods.send](agentId, 'next')
  assert.deepEqual(socket.sent.slice(1), [
    { type: 'oa:call', method: methods.send, args: [agentId, body], requestId: '1' },
    { type: 'oa:call', method: methods.send, args: [agentId, 'next'], requestId: '2' },
  ])
  socket.receive({ type: 'oa:result', requestId: '1', ok: true, value: null })
  socket.receive({ type: 'oa:result', requestId: '2', ok: true })
  assert.deepEqual(await Promise.all([first, second]), [null, undefined])
  assert.equal(ended.aborted, false)
})

test('native command results and errors are not interpreted as acknowledgement schemas', async (t) => {
  const { backend, socket, plugins, ended } = await setup(t)
  const receipt = backend[methods.cancel](agentId)
  socket.receive({ type: 'oa:result', requestId: '1', ok: true, value: {} })
  assert.deepEqual(await receipt, {})
  const failure = {
    name: 'RpcError', code: 'PROVIDER', message: 'original', outcome: 'unknown', serverId: 'server',
    agent: { id: agentId }, cause: { name: 'TypeError', message: 'reason' }, extra: 42,
  }
  const call = backend[methods.get](agentId)
  const plugin = plugins.invoke(methods.get, [agentId])
  const subscription = plugins.subscribe(methods.watch, [[agentId]])
  const reader = subscription[Symbol.asyncIterator]()
  socket.receive({ type: 'oa:result', requestId: '2', ok: false, error: failure })
  socket.receive({ type: 'oa:api.end', key: 'p1', error: failure })
  socket.receive({ type: 'oa:stream.item', subscriptionId: '3', item })
  socket.receive({ type: 'oa:stream.end', subscriptionId: '3', error: failure })
  assert.deepEqual(await reader.next(), { done: false, value: item })
  for (const request of [call, plugin, reader.next()]) {
    await assert.rejects(request, (error) => {
      assert.ok(error instanceof Error && error.cause instanceof Error)
      assert.deepEqual(JSON.parse(JSON.stringify(error)), failure)
      return true
    })
  }
  assert.equal(ended.aborted, false)
})
