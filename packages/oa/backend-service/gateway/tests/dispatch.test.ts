import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, realpathSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createConnection } from 'node:net'
import { methods, PluginFeed, type AgentHistory, type BackendHandlers, type QueueSnapshot } from '@openatelier/contracts-backend'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { startGateway } from '../src/index.ts'
import { apiIds, apiWire, type Json } from '@openatelier/contracts-plugin'
import { snapshot } from './snapshot.ts'
import { setup, noFiles, noGrant } from './fixture.ts'
import { Access, type Binding } from '../src/access.ts'
import { pluginService } from '../src/plugins.ts'

const reader = 'oa:sample.reader'
const base = { permission: 'oa:agents.read', summary: 'sample' }
const local = { ...base, input: { type: 'object' }, output: { type: 'integer' } } as const
const own = 'oa:sample.own'
const feed = 'oa:sample.feed'
const duplex = 'oa:sample.duplex'
const queue = 'oa:sample.queue'
const directory: AgentHistory = {
  requestId: 'original', pageInfo: { hasMore: false, nextCursor: null, prevCursor: null },
  entries: [{ agent: { ...snapshot('another-agent'), provider: 'claude', workspaceId: 'another' }, project: null }],
}
const history = { ...directory, extra: Array.from({ length: 60 }).reduce<unknown>(value => ({ value }), { constructor: 'kept' }) }
const first = { kind: 'snapshot', value: { subscriptionId: 'native', extra: true } }
const failure = Object.assign(Error('native failure'), { code: 'NATIVE', extra: 123 })
const waiting = { id: 'one', text: 'next' }
const queued = {
  status: 'error', data: { items: [waiting], byId: new Map([['one', waiting]]), meta: {} }, hasOlder: false, loadingOlder: false,
  error: failure, pending: new Set(['one']),
} as unknown as QueueSnapshot

function fixture() {
  const calls: unknown[][] = []
  const backend = {
    [methods.bootstrap]() { assert.fail('No call requires a prior bootstrap') },
    [methods.providers]() { return { providers: [{ id: 'codex' }] } },
    [methods.history](...args: unknown[]) { calls.push([methods.history, ...args]); return history },
    [methods.watch](...args: unknown[]) {
      calls.push([methods.watch, ...args])
      const stream = new PluginFeed<unknown>(() => {})
      stream.push(first)
      return stream
    },
    [methods.lastView]() { calls.push([methods.lastView]); return null },
  } as unknown as BackendHandlers
  const bindings: Binding[] = [
    { kind: 'own', api: { ...local, id: own, type: 'call' }, handle(input) { calls.push([own, input]); return 1 } },
    { kind: 'feed', api: { ...local, id: feed, type: 'subscribe' }, handle(input) {
      calls.push([feed, input]); return { getSnapshot: () => 2, subscribe: () => () => {} }
    } },
    { kind: 'duplex', api: { ...local, id: duplex, type: 'duplex' }, handle(input, out) {
      calls.push([duplex, input]); return { receive: value => out.send(value), closed() {} }
    } },
    { kind: 'store', api: { ...base, id: queue, type: 'subscribe', method: 'agentQueue' }, max: 1,
      handle(...args) { calls.push([queue, ...args]); return { getSnapshot: () => queued, subscribe: () => () => {} } } },
  ]
  return { backend, bindings, calls }
}

test('all six kinds use the same handler once per authorized entry, without reading bootstrap', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-dispatch-'))
  t.after(() => rmSync(root, { recursive: true }))
  const { backend, bindings, calls } = fixture()
  const owner = new AbortController().signal
  const access = new Access(() => backend, bindings, noGrant)
  const service = await pluginService(root, [{ id: reader, name: 'reader', version: '1', permissions: [base.permission], apis: [], contributes: [] }],
    access, async () => assert.fail('official plugin has no process'))
  t.after(() => service.close())
  const sent: Json[] = []
  const out = { signal: new AbortController().signal, send: (value: Json) => sent.push(value), end: () => assert.fail(), buffered: 0 }
  for (const plugin of [false, true]) {
    const call = (id: string, args: Json[]) => plugin ? service.invoke(owner, id, id === own ? args[0] : args, reader) : access.dispatch(owner, id, 'call', args)
    assert.deepEqual(await call(methods.history, []), history)
    assert.equal(await call(own, [{}]), 1)
    for (const [id, args, expected] of [
      [methods.watch, [['a']], first], [feed, [{}], 2],
      [queue, ['a'], queued],
    ] as const) {
      const stream = plugin ? service.subscribe(owner, id, args, reader)
        : access.dispatch(owner, id, 'subscribe', args)
      assert.deepEqual(await stream[Symbol.asyncIterator]().next(), { value: expected, done: false })
      await stream.release()
    }
    const port = plugin ? service.connect(owner, duplex, [{}], reader, new AbortController().signal, out, async () => {})
      : access.dispatch(owner, duplex, 'duplex', [{}], out)
    port.receive(3)
    port.closed()
  }
  assert.deepEqual(sent, [3, 3])
  const expected = [[methods.history], [own, {}], [methods.watch, ['a']], [feed, {}], [queue, 'a'], [duplex, {}]]
  assert.deepEqual(calls, [...expected, ...expected])
  for (const id of [methods.editLayout, methods.lastView]) await assert.rejects(service.invoke(owner, id, {}, reader), { code: 'oa:error.not-found' })
  await assert.rejects(service.invoke(owner, methods.send, ['a', 'x'], reader), { code: 'oa:error.forbidden' })
  await assert.rejects(service.invoke(owner, methods.history, [{ requestId: 'bad' }], reader), { code: 'oa:error.invalid', message: /requestId/ })
  assert.throws(() => access.dispatch(owner, 'oa:missing', 'call', []), { code: 'oa:error.not-found' })
  assert.deepEqual(await access.dispatch(owner, methods.lastView, 'call', []), null)
  const cli = command(root)
  assert.equal((await cli(own)).error.code, 'oa:error.forbidden')
  assert.deepEqual(await cli(methods.history), { ok: true, value: history })
  assert.deepEqual(calls, [...expected, ...expected, [methods.lastView], [methods.history]])
})

function command(root: string) {
  const { token, socket } = JSON.parse(readFileSync(join(root, 'run/backend.json'), 'utf8'))
  return async (id: string, input: unknown = []) => {
    const connection = createConnection(socket)
    connection.write(JSON.stringify({ token, method: apiWire.invoke, id, input }) + '\n')
    let line = ''
    for await (const chunk of connection) line += chunk
    return JSON.parse(line)
  }
}

test('a page, its plugin, a managed process and an authenticated command see the same native history', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-entries-'))
  const directory = join(root, 'plugins', 'reader')
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const pluginId = 'oa:user.reader'
  const proxy = pluginId + '.read'
  const grants = ['oa:agents.read', 'oa:backend.run', proxy]
  writeFileSync(join(directory, 'manifest.json'), JSON.stringify({
    id: pluginId, version: '1', name: 'reader', contributes: [], backend: 'backend.mjs', permissions: grants,
    apis: [{ ...local, id: proxy, permission: proxy, type: 'call', output: { type: 'string' },
      input: { type: 'object', properties: { target: { type: 'string' } } } }],
  }), { mode: 0o600 })
  writeFileSync(join(directory, 'backend.mjs'), `export default {
    '${proxy}': async ({target},ctx) => {
      if (!target) return JSON.stringify(await ctx.invoke('${methods.history}'))
      if (target === '${own}') return JSON.stringify(await ctx.invoke(target, {}))
      const input = target === '${methods.watch}' ? [['a']] : target === '${queue}' ? ['a'] : {}
      for await (const item of ctx.subscribe(target, input)) {
        if (target !== '${queue}') return JSON.stringify(item)
        const { error, pending, data: { items, byId } } = item
        return JSON.stringify([
          pending.has('one'), byId.has('one'), byId.get('one') === items[0], items[0], error instanceof Error, error.message, error.extra,
        ])
      }
    }
  }`, { mode: 0o600 })
  const { calls, backend, bindings } = fixture()
  const callers: AbortSignal[] = []
  const gateway = await startGateway({
    backend(owner) { callers.push(owner); return backend }, files: noFiles,
    dataRoot: root, capabilities: bindings,
  })
  t.after(async () => { await gateway.close(); rmSync(root, { recursive: true }) })
  const cli = command(root)
  const catalog = (await cli(apiIds.list, {})).value
  const ids = catalog.apis.map((api: { id: string }) => api.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of [methods.history, methods.watch, feed, own, duplex, queue]) assert.equal(ids.includes(id), true)
  const staged = catalog.plugins.find((item: { manifest: { id: string } }) => item.manifest.id === pluginId)
  assert.equal((await cli(apiIds.install, { id: pluginId, digest: staged.digest, grants })).ok, true)
  assert.equal((await cli(apiIds.enable, { id: pluginId })).ok, true)
  const origin = gateway.origin
  const url = origin + '/oa:wire/' + new URL(origin).port
  const token = new URL(gateway.issueLaunchUrl()).hash.slice('#oa:access='.length)
  const login = await fetch(url, { method: 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token } })
  const ws = new WebSocket(url, { origin, headers: { cookie: login.headers.get('Set-Cookie')!.split(';')[0]! } })
  await once(ws, 'open')
  async function exchange(frame: object) {
    const signal = new AbortController()
    const close = () => signal.abort()
    ws.once('close', close)
    try {
      const reply = once(ws, 'message', { signal: signal.signal })
      ws.send(JSON.stringify(frame))
      return JSON.parse((await reply)[0].toString())
    } finally { ws.off('close', close) }
  }
  const hello = { type: 'oa:hello', protocol: 'oa:1' }
  assert.deepEqual(await exchange(hello), hello)
  const page = { type: 'oa:call', method: methods.history, requestId: 'key', args: [] }
  const plugin = { type: apiWire.invoke, id: methods.history, key: 'key', pluginId, input: [] }
  assert.equal((await exchange({ ...page, method: 'oa:missing' })).error.code, 'oa:error.not-found')
  for (const wrong of [
    { ...page, method: methods.watch }, { ...plugin, id: methods.watch },
    { type: 'oa:stream.open', method: methods.history, subscriptionId: 'key', args: [] },
    { type: 'oa:stream.open', method: methods.history, subscriptionId: 'key', args: [], pluginId },
  ]) {
    assert.equal((await exchange(wrong)).error.code, 'oa:error.unsupported')
    assert.deepEqual(await exchange({ type: 'oa:ping' }), { type: 'oa:pong' })
  }
  assert.equal((await exchange({ ...plugin, id: methods.send })).error.code, 'oa:error.forbidden')
  assert.equal((await exchange({ ...plugin, id: methods.lastView })).error.code, 'oa:error.not-found')
  assert.equal((await exchange({ ...page, args: [{ subscribe: true }] })).error.code, 'oa:error.invalid')
  for (const key of ['requestId', 'subscribe', 'onEvent', 'signal']) {
    const denied = await exchange({ ...plugin, input: [{ [key]: false }] })
    assert.equal(denied.error.code, 'oa:error.invalid')
    assert.match(denied.error.message, new RegExp(key))
  }
  assert.equal((await exchange({ ...plugin, input: ['a', 'b'] })).error.code, 'oa:error.invalid')
  assert.equal(calls.length, 0)
  assert.deepEqual((await exchange(page)).value, history)
  assert.deepEqual((await exchange(plugin)).value, history)
  assert.deepEqual(JSON.parse((await exchange({ ...plugin, id: proxy, input: {} })).value), history)
  assert.deepEqual(await cli(methods.history), { ok: true, value: history })
  assert.deepEqual(calls, Array(4).fill([methods.history]))
  assert.deepEqual(callers.map(owner => owner.aborted), [false, false, true])
  assert.deepEqual(await cli(methods.history), { ok: true, value: history })
  assert.deepEqual(callers.map(owner => owner.aborted), [false, false, true, true])
  assert.equal(new Set(callers).size, 4)
  calls.length = 0
  async function fromProcess(target: string) {
    const reply = await exchange({ ...plugin, id: proxy, input: { target } })
    assert.equal(reply.type, apiWire.result)
    return JSON.parse(reply.value)
  }
  assert.equal(await fromProcess(own), 1)
  assert.deepEqual(await fromProcess(methods.watch), first)
  assert.equal(await fromProcess(feed), 2)
  assert.deepEqual(await fromProcess(queue), [true, true, true, waiting, true, 'native failure', 123])
  assert.deepEqual(calls, [[own, {}], [methods.watch, ['a']], [feed, {}], [queue, 'a']])
  assert.equal((await cli(own, {})).error.code, 'oa:error.forbidden')
  assert.equal((await cli(apiIds.disable, { id: pluginId })).ok, true)
  assert.equal((await exchange(plugin)).error.code, 'oa:error.forbidden')
  assert.equal(calls.length, 4)
  assert.deepEqual(callers.map(owner => owner.aborted), [false, true, true, true])
  ws.close()
  await t.waitFor(() => assert.ok(callers.every(owner => owner.aborted)))
})

test('store errors are data; retry uses the same source, with one unacknowledged snapshot', async () => {
  let changed: () => void = () => assert.fail('not subscribed')
  let released = 0
  let retries = 0
  let reads = 0
  const state: QueueSnapshot = {
    status: 'error', data: null, hasOlder: false, loadingOlder: true, error: failure, pending: new Set(['first']),
  }
  let current = state
  const source = {
    subscribe(notify: () => void) {
      changed = notify
      return () => { released++ }
    },
    getSnapshot() { reads++; return current },
    retry() {
      retries++
      current = { ...state, status: 'retrying', error: null, pending: new Set() }
      changed()
    },
  }
  const { backend } = fixture()
  const owner = new AbortController().signal
  const access = new Access(() => backend, [
    { kind: 'store', api: { ...base, id: queue, type: 'subscribe', method: 'agentQueue' }, max: 1, handle: () => source },
    { kind: 'own', api: { ...local, id: own, type: 'call' }, handle() { source.retry(); return retries } },
  ], noGrant)
  const stream = access.dispatch(owner, queue, 'subscribe', ['a'])
  const iterator = stream[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), { done: false, value: state })
  assert.equal(await access.dispatch(owner, own, 'call', [{}]), 1)
  for (let i = 0; i < 1000; ++i) {
    current = { ...current, pending: new Set([String(i)]) }
    changed()
    await new Promise(resolve => setImmediate(resolve))
  }
  assert.equal(reads, 1)
  assert.equal(released, 0)
  stream.ack!()
  assert.deepEqual(await iterator.next(), { done: false, value: {
    ...state, status: 'retrying', pending: new Set(['999']), error: null,
  } })
  assert.equal(reads, 2)
  await stream.release()
  stream.ack!()
  changed()
  assert.deepEqual(await iterator.next(), { done: true, value: undefined })
  assert.equal(released, 1)
  assert.equal(reads, 2)
})

test('page and both plugin paths deliver every send argument to the same handler', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-send-'))
  t.after(() => rmSync(root, { recursive: true }))
  const folder = join(root, 'plugins', 'writer')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const id = 'oa:user.writer'
  const proxy = id + '.send'
  const grants = ['oa:backend.run', 'oa:agents.write', proxy]
  const args = ['agent', '  first\nsecond  ', { messageId: 'client-message', activeTurnBehavior: 'queue', extra: { value: null } }] as const
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify({
    id, version: '1', name: 'writer', contributes: [], backend: 'backend.mjs', permissions: grants,
    apis: [{ ...local, id: proxy, permission: proxy, type: 'call', output: { type: 'string' } }],
  }), { mode: 0o600 })
  writeFileSync(join(folder, 'backend.mjs'), `export default {
    '${proxy}': async (_, ctx) => JSON.stringify(await ctx.invoke('${methods.send}', ${JSON.stringify(args)}))
  }`, { mode: 0o600 })
  const { connect, calls } = await setup(t, root)
  const cli = command(root)
  const staged = (await cli(apiIds.list, {})).value.plugins.find((entry: { manifest: { id: string } }) => entry.manifest.id === id)
  assert.equal((await cli(apiIds.install, { id, digest: staged.digest, grants })).ok, true)
  assert.equal((await cli(apiIds.enable, { id })).ok, true)
  const { backend, plugins } = await connect()
  const result = { deliveryStatus: 'queued', ...args[2] }
  const receipts = [await backend[methods.send](...args), await plugins.invoke(methods.send, args, id),
    JSON.parse(String(await plugins.invoke(proxy, {}, id)))]
  assert.deepEqual(calls, Array(3).fill([methods.send, ...args]))
  assert.deepEqual(receipts, Array(3).fill(result))
})

test('a store without a snapshot sends nothing until it has one', async () => {
  const { backend } = fixture()
  let current: QueueSnapshot | undefined
  let changed = () => {}
  const access = new Access(() => backend, [{
    kind: 'store', api: { ...base, id: queue, type: 'subscribe', method: 'agentQueue' }, max: 1,
    handle: () => ({ getSnapshot: () => current, subscribe(listener) { changed = listener; return () => {} } }),
  }], noGrant)
  const stream = access.dispatch(new AbortController().signal, queue, 'subscribe', ['a'])
  let received: unknown
  const next = stream[Symbol.asyncIterator]().next().then((item) => { received = item.value })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(received, undefined)
  current = { status: 'loading', data: null, hasOlder: false, loadingOlder: false, error: null, pending: new Set() }
  changed()
  await next
  assert.equal(received, current)
  await stream.release()
})
