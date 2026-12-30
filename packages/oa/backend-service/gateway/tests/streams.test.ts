import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { BackendError, methods, type Open } from '@openatelier/contracts-backend'
import { type Json } from '@openatelier/contracts-plugin'
import type { Binding } from '../src/index.ts'
import { WebSocket, WebSocketServer } from 'ws'
import { startGateway } from '../src/index.ts'
import { a, fake, first, setup, noFiles } from './fixture.ts'

const schema = { permission: 'oa:agents.read', summary: 'test', input: { type: 'object' }, output: { type: 'integer' } } as const
const feed = 'oa:sample.feed'
const duplex = 'oa:sample.duplex'
const call = 'oa:sample.call'

async function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-stream-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const error = new BackendError('oa:error.rejected', 'source failed')
  const state = {
    reads: 0, version: 0, closed: 0, cancelled: 0, failOnOpen: false, fail: () => {}, changed: () => {},
    received: [] as Json[], output: undefined as Parameters<Open<Json, Json, Json>>[1] | undefined,
  }
  const bindings: Binding[] = [
    { api: { ...schema, id: call, type: 'call' }, kind: 'own', handle: () => state.version },
    { api: { ...schema, id: feed, type: 'subscribe' }, kind: 'feed', handle: () => ({
      getSnapshot() { state.reads++; return state.version },
      subscribe(changed, failed) {
        state.fail = () => failed(error)
        state.changed = () => { state.version++; changed() }
        if (state.failOnOpen) state.fail()
        else state.changed()
        return () => { state.cancelled++ }
      },
    }) },
    { api: { ...schema, id: duplex, type: 'duplex' }, kind: 'duplex', handle(_, out) {
      state.output = out
      return {
        receive(value) { state.received.push(value); out.send(value) },
        closed() { state.closed++ },
      }
    } },
  ]
  const f = await setup(t, root, bindings, [{
    id: 'oa:sample', name: 'sample', version: '1', permissions: [schema.permission], apis: [], contributes: [],
  }])
  const client = await f.connect()
  return { ...f, client, state, error }
}

test('feed coalesces complete snapshots, ends on error and releases exactly once even during open', async (t) => {
  const { client: { plugins }, state, error } = await fixture(t)
  const source = plugins.subscribe(feed)
  const reader = source[Symbol.asyncIterator]()
  assert.deepEqual(await reader.next(), { value: 1, done: false })
  const before = state.reads
  for (let n = 0; n < 1000; n++) state.changed()
  assert.equal(await plugins.invoke(call, {}), 1001)
  assert.deepEqual(await reader.next(), { value: 1001, done: false })
  assert.equal(state.reads - before, 1)
  state.fail()
  await assert.rejects(reader.next(), error)
  await source.release()
  assert.equal(state.cancelled, 1)
  state.failOnOpen = true
  await assert.rejects(plugins.subscribe(feed)[Symbol.asyncIterator]().next(), error)
  assert.equal(state.cancelled, 2)
  state.failOnOpen = false
  const resumed = plugins.subscribe(feed)
  assert.equal((await resumed[Symbol.asyncIterator]().next()).value, 1002)
  await resumed.release()
  const early = plugins.subscribe(feed)
  await early.release()
  await t.waitFor(() => assert.equal(state.cancelled, 4))
  state.changed()
  assert.equal((await early[Symbol.asyncIterator]().next()).done, true)
  assert.equal(await plugins.invoke(call, {}), 1004)
})

test('duplex is ordered and writable only between opened and end, each side can close', async (t) => {
  const { client, state } = await fixture(t)
  const port = client.plugins.connect(duplex)
  assert.throws(() => port.send(0), { code: 'oa:error.conflict' })
  await port.opened
  const reader = port[Symbol.asyncIterator]()
  const values = Array.from({ length: 1000 }, (_, i) => i)
  for (const value of values) port.send(value)
  for (const value of values) assert.deepEqual(await reader.next(), { value, done: false })
  assert.deepEqual(state.received, values)
  state.output!.end()
  state.output!.send(-1)
  state.output!.send('discarded')
  assert.equal((await reader.next()).done, true)
  assert.throws(() => port.send(1), { code: 'oa:error.conflict' })
  await port.release()
  assert.equal(state.closed, 1)
  const next = client.plugins.connect(duplex, {})
  await next.opened
  await next.release()
  assert.throws(() => next.send(1), { code: 'oa:error.conflict' })
  await t.waitFor(() => assert.equal(state.closed, 2))
  const last = client.plugins.connect(duplex)
  await last.opened
  client.close()
  await t.waitFor(() => assert.equal(state.closed, 3))
  assert.throws(() => last.send(1), { code: 'oa:error.conflict' })
})

test('only declared capabilities are callable by a plugin and invalid input does not retire the peer', async (t) => {
  const { client, summary, sockets } = await fixture(t)
  const { backend, plugins } = client
  const ids = (await plugins.catalog()).apis.map(api => api.id)
  const pageStreams: string[] = [methods.readLayout, methods.readPreferences, methods.watchEvents]
  const pageCalls: string[] = [
    methods.editLayout, methods.lastView, methods.editPreferences, methods.suggestDirectories, methods.grantFile,
  ]
  for (const method of Object.values(methods)) {
    if (pageStreams.includes(method)) {
      const input = method === methods.watchEvents ? [['providers_snapshot_update']] : undefined
      await assert.rejects(plugins.subscribe(method, input, 'oa:sample')[Symbol.asyncIterator]().next(), { code: 'oa:error.not-found' })
      assert.equal(ids.includes(method), false)
    } else if (pageCalls.includes(method)) {
      const input = method === methods.suggestDirectories ? [{ query: 'a' }] : {}
      await assert.rejects(plugins.invoke(method, input), { code: 'oa:error.not-found' })
      assert.equal(ids.includes(method), false)
    } else assert.equal(ids.filter(id => id === method).length, 1)
  }
  await assert.rejects(plugins.invoke(call, { forbidden: true }), { code: 'oa:error.invalid' })
  await assert.rejects(plugins.subscribe(feed, { invalid: true })[Symbol.asyncIterator]().next(), { code: 'oa:error.invalid' })
  await assert.rejects(plugins.connect(duplex, { invalid: true }).opened, { code: 'oa:error.invalid' })
  assert.deepEqual(await backend[methods.send]('invalid', ' ', { messageId: '' }), { deliveryStatus: 'queued', messageId: '' })
  assert.deepEqual(await backend[methods.bootstrap](), summary)
  assert.equal(sockets.length, 1)
})

test('all streams share the 64 MiB connection limit including the next frame', async (t) => {
  const { client, sockets, state } = await fixture(t)
  const { backend, plugins } = client
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  let buffered = 33 * 1024 * 1024
  t.mock.getter(WebSocket.prototype, 'bufferedAmount', function (this: WebSocket) {
    return sockets.includes(this) ? 0 : buffered
  })
  const watch = backend[methods.watch]([a])
  assert.deepEqual(await watch[Symbol.asyncIterator]().next(), { done: false, value: first(a) })
  const source = plugins.subscribe(feed)
  assert.equal((await source[Symbol.asyncIterator]().next()).value, 1)
  const port = plugins.connect(duplex)
  await port.opened
  const reader = port[Symbol.asyncIterator]()
  assert.equal(state.output!.buffered, buffered)
  port.send(7)
  assert.deepEqual(await reader.next(), { value: 7, done: false })
  assert.equal(client.ended.aborted, false)
  buffered = 64 * 1024 * 1024 - 1
  port.send(8)
  await assert.rejects(reader.next(), { code: 'oa:error.disconnected', outcome: 'unknown' })
  assert.equal(client.ended.aborted, true)
  assert.equal(state.closed, 1)
  assert.equal(state.cancelled, 1)
})

test('the three built-in declarations and their bindings share one entry each', async (t) => {
  const { client: { plugins } } = await fixture(t)
  const catalog = await plugins.catalog()
  for (const entries of [catalog.apis, catalog.plugins.find(item => item.kind === 'public')!.manifest.apis]) {
    for (const id of [call, feed, duplex]) assert.equal(entries.filter(api => api.id === id).length, 1)
  }
  assert.equal(await plugins.invoke(call, {}), 0)
  const stream = plugins.subscribe(feed)
  assert.deepEqual(await stream[Symbol.asyncIterator]().next(), { done: false, value: 1 })
  await stream.release()
  const port = plugins.connect(duplex)
  await port.opened
  port.send(31)
  assert.deepEqual(await port[Symbol.asyncIterator]().next(), { done: false, value: 31 })
  await port.release()
})

test('startup reports the conflicting identifier for duplicate implementations or declarations', async (t) => {
  const dataRoot = realpathSync(mkdtempSync('/tmp/oa-binding-'))
  t.after(() => rmSync(dataRoot, { force: true, recursive: true }))
  const binding = (id: string): Binding => ({ api: { ...schema, id, type: 'call' }, kind: 'own', handle: () => 42 })
  for (const entries of [[binding(call), binding(call)], [binding(methods.editLayout)], [binding('oa:plugins.list')]]) {
    const id = entries[0]!.api.id
    await assert.rejects(async () => {
      const gateway = await startGateway({ dataRoot, backend: () => fake().backend, files: noFiles, capabilities: entries })
      await gateway.close()
    }, (error: BackendError) => error.code === 'oa:error.conflict' && error.message.includes(id))
  }
})

test('a feed has only one snapshot in flight until read, including changes across event loop turns', async (t) => {
  const { client, sockets, state } = await fixture(t)
  const items: number[] = []
  sockets[0]!.on('message', (raw) => {
    const frame = JSON.parse(raw.toString())
    if (frame.type === 'oa:stream.item') items.push(frame.item)
  })
  const stream = client.plugins.subscribe(feed)
  const reader = stream[Symbol.asyncIterator]()
  await t.waitFor(() => assert.equal(items.length > 0, true))
  for (let n = 0; n < 1000; n++) {
    state.changed()
    await new Promise<void>(resolve => setImmediate(resolve))
  }
  assert.equal(await client.plugins.invoke(call, {}), 1001)
  assert.deepEqual(items, [1])
  assert.deepEqual(await reader.next(), { done: false, value: 1 })
  await t.waitFor(() => assert.deepEqual(items, [1, 1001]))
  state.fail()
  assert.equal(await client.plugins.invoke(call, {}), 1001)
  await t.waitFor(() => assert.equal(state.cancelled, 1))
  await assert.rejects(reader.next(), { code: 'oa:error.rejected' })
  await stream.release()
  assert.equal(state.cancelled, 1)
})

for (const mode of ['cancel', 'disconnect']) {
  test(`feed ${mode} does not wait for an acknowledgement`, async (t) => {
    const { client, state } = await fixture(t)
    const stream = client.plugins.subscribe(feed)
    await t.waitFor(() => assert.equal(state.reads, 1))
    if (mode === 'cancel') await stream.release()
    else client.close()
    await t.waitFor(() => assert.equal(state.cancelled, 1))
    await stream.release()
    assert.equal(state.cancelled, 1)
  })
}

test('a paste just under 8 MiB survives JSON escaping on the shared 101 MiB socket', async (t) => {
  const upgrade = t.mock.method(WebSocketServer.prototype, 'handleUpgrade')
  const root = realpathSync(mkdtempSync('/tmp/oa-paste-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const f = await setup(t, root, [{
    api: { ...schema, id: duplex, type: 'duplex' }, kind: 'duplex',
    handle: (_, out) => ({ receive(value) { out.send(typeof value === 'string' ? value.length : 0) }, closed() {} }),
  }])
  const client = await f.connect()
  const socket = f.sockets[0]!
  let subscriptionId: string | undefined
  socket.once('message', (raw) => { subscriptionId = JSON.parse(raw.toString()).subscriptionId })
  const port = client.plugins.connect(duplex)
  await port.opened
  assert.ok(subscriptionId)
  const value = '\n'.repeat(8 * 1024 * 1024 - 1)
  // Exercise the gateway independently of the browser's outbound limit.
  socket.send(JSON.stringify({ type: 'oa:stream.send', subscriptionId, value }))
  assert.equal((await port[Symbol.asyncIterator]().next()).value, value.length)
  assert.deepEqual(await client.backend[methods.bootstrap](), f.summary)
  const server = upgrade.mock.calls[0]!.this
  assert.ok(server instanceof WebSocketServer)
  assert.equal(server.options.maxPayload, 101 * 1024 * 1024)
  await port.release()
})
