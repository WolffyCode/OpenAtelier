/** Controlled browser callbacks for delivery order, handshakes and reader pressure. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { methods, protocol, type ClientFrame, type TimelineItem } from '@openatelier/contracts-backend'
import { connectBackend } from '../src/index.ts'

const agentId = '253d3033-5284-4058-9d5a-c42abeae831e'
const hello = { type: 'oa:hello', protocol }
const item: TimelineItem = { kind: 'oa:snapshot', value: { requestId: 'ready', subscriptionId: 'native', agentIds: [agentId] } }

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
  socket.receive({ type: 'oa:result', requestId: '1', ok: false, error: { code: 'oa:error.invalid', message: 'Invalid request' } })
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

test('a malformed acknowledgement leaves a write unconfirmed and ends outstanding reads', async (t) => {
  const { socket, backend, ended } = await setup(t)
  const write = backend[methods.cancel](agentId)
  const read = backend[methods.get]({ agentId })
  const watch = backend[methods.watch]([agentId])[Symbol.asyncIterator]().next()
  socket.receive({ type: 'oa:result', requestId: '1', ok: true, value: {} })
  await assert.rejects(write, { code: 'oa:error.unconfirmed' })
  await assert.rejects(read, { code: 'oa:error.invalid' })
  await assert.rejects(watch, { code: 'oa:error.invalid' })
  assert.equal(ended.aborted, true)
})

test('full reader queue closes only that stream, once, and ignores late delivery', async (t) => {
  const { socket, backend, ended } = await setup(t)
  const stalled = backend[methods.watch]([agentId])
  const active = backend[methods.watch]([agentId])
  const frame = { type: 'oa:stream.item', subscriptionId: '1', item }
  for (let i = 0; i < 256; i++) socket.receive(frame)
  assert.equal(socket.sent.length, 3)
  socket.receive(frame)
  assert.deepEqual(socket.sent.at(-1), { type: 'oa:stream.close', subscriptionId: '1' })
  socket.receive(frame)
  await assert.rejects(stalled[Symbol.asyncIterator]().next(), { code: 'oa:error.overflow' })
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

test('a timed-out write has unknown delivery and never triggers a retry', async (t) => {
  const { socket, backend, ended } = await setup(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = backend[methods.send](agentId, 'once', { messageId: 'one' })
  t.mock.timers.tick(60_000)
  await assert.rejects(pending, { code: 'oa:error.unconfirmed' })
  assert.equal(ended.aborted, true)
  assert.equal(socket.sent.length, 2)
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
