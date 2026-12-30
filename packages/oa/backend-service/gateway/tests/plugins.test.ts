import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import { apiIds, apiWire, parseCatalog, type PluginManifest } from '@openatelier/contracts-plugin'
import { fake, setup, noGrant } from './fixture.ts'
import { Access } from '../src/access.ts'
import { pluginService } from '../src/plugins.ts'

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-gateway-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const stage = (slug: string, declaration: Partial<PluginManifest>, code: string) => {
    const path = join(root, 'plugins', slug)
    mkdirSync(path, { recursive: true, mode: 0o700 })
    const manifest = {
      id: 'oa:user.' + slug, name: slug, version: '1', permissions: [], apis: [], backend: 'backend.mjs',
      contributes: [], ...declaration,
    }
    writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
    writeFileSync(join(path, 'backend.mjs'), code, { mode: 0o600 })
    return manifest.id
  }
  async function invoke(id: string, input: unknown, invalid = false) {
    const { socket, token } = JSON.parse(readFileSync(join(root, 'run', 'backend.json'), 'utf8'))
    const peer = createConnection(socket)
    peer.write(JSON.stringify({ token: invalid ? 'wrong' : token, method: apiWire.invoke, id, input }) + '\n')
    let result = ''
    for await (const chunk of peer) result += chunk
    const frame = JSON.parse(result)
    if (!frame.ok) throw frame.error
    return frame.value
  }
  async function install(id: string) {
    const entry = parseCatalog(await invoke(apiIds.list, {})).plugins.find(item => item.manifest.id === id)!
    await invoke(apiIds.install, { id, digest: entry.digest, grants: entry.manifest.permissions })
    await invoke(apiIds.enable, { id })
    return entry.digest!
  }
  return { root, stage, invoke, install }
}

const action = (id: string, stream = false) => ({
  id, permission: id, summary: 'test', input: { type: 'object' }, output: { type: 'integer' }, type: stream ? 'subscribe' : 'call',
} as const)

test('the CLI and page use one instance, lifecycle stream and validated handlers', async (t) => {
  const { root, stage, invoke, install } = fixture(t)
  const count = 'oa:user.demo.counter'
  const changes = 'oa:user.demo.stream'
  const bad = 'oa:user.demo.bad'
  const owner = stage('demo', {
    apis: [{ ...action(count), command: ['demo', 'counter'] }, action(changes, true), action(bad)],
    permissions: ['oa:backend.run', count, changes, bad],
  }, `let value=0; export default {
    '${count}': () => ++value,
    '${changes}': async function* (_,c) { yield ++value; await c.delay(20000) },
    '${bad}': () => 'not an integer'
  }`)
  const f = await setup(t, root)
  const { plugins } = await f.connect()
  const changesFeed = plugins.changes()
  const stream = changesFeed[Symbol.asyncIterator]()
  const first = (await stream.next()).value
  assert.equal(first.plugins.length, 1)
  await assert.rejects(plugins.invoke(apiIds.install, { id: owner, digest: 'fake', grants: [] }), { code: 'oa:error.forbidden' })
  await assert.rejects(invoke(apiIds.list, {}, true), { code: 'oa:error.unauthorized' })
  await install(owner)
  assert.equal((await stream.next()).value.plugins[1].state, 'disabled')
  assert.equal((await stream.next()).value.plugins[1].state, 'active')
  assert.equal(await invoke(count, {}), 1)
  assert.equal(await plugins.invoke(count, {}), 2)
  await assert.rejects(plugins.invoke(count, { foreign: 123 }), { code: 'oa:error.invalid' })
  await assert.rejects(plugins.invoke(bad, {}), { code: 'oa:error.invalid' })
  const sub = plugins.subscribe(changes, {})[Symbol.asyncIterator]()
  assert.deepEqual(await sub.next(), { value: 3, done: false })
  await invoke(apiIds.disable, { id: owner })
  assert.equal((await stream.next()).value.plugins[1].state, 'disabled')
  assert.ok((await sub.next().catch(() => ({ done: true }))).done)
  await assert.rejects(plugins.invoke(count, {}), { code: 'oa:error.not-found' })
  await changesFeed.release()
  assert.equal((await plugins.catalog()).apis.some(item => item.id === count), false)
})

test('a backend receives only explicitly granted API results, never administrative access', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const result = 'oa:user.reader.result'
  const read = stage('reader', {
    permissions: ['oa:backend.run', result, 'oa:app.read'],
    apis: [{ ...action(result), command: ['reader', 'result'] }],
  }, `export default { '${result}': async (_,ctx) => {
    const summary=await ctx.invoke('${apiIds.bootstrap}',{})
    let total=summary.workspace.id==='work' && summary.status==='oa:ready' && !('providers' in summary) ? 1 : 0
    for(const name of ['${apiIds.disable}','${apiIds.history}']) {
      try { await ctx.invoke(name,name==='oa:plugins.disable'?{id:'oa:user.reader'}:{}) }
      catch(e) { if (e.code==='oa:error.forbidden' && e.message==='Access denied') total++ }
    }
    return total
  } }`)
  await setup(t, root)
  await install(read)
  assert.equal(await invoke(result, {}), 3)
})

test('a crashing backend loses registrations immediately and survives restart only as a stopped record', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const crash = 'oa:user.crash.trigger'
  const owner = stage('crash', {
    permissions: ['oa:backend.run', crash], apis: [action(crash)],
  }, `export default { '${crash}': () => { Promise.reject(new Error('never forward')); return 1 } }`)
  const f = await setup(t, root)
  const { plugins } = await f.connect()
  await install(owner)
  await plugins.invoke(crash, {}).catch(() => null)
  await t.waitFor(async () => assert.equal((await plugins.catalog()).plugins[1]?.state, 'stopped'))
  await assert.rejects(invoke(crash, {}), { code: 'oa:error.not-found' })
  assert.equal((await plugins.catalog()).plugins[0]?.state, 'active')
})

test('disabling a caller releases its idle public feed without waiting for another event', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const watch = 'oa:user.listener.watch'
  const changes = 'oa:sample.changes'
  const listener = stage('listener', {
    permissions: ['oa:backend.run', watch, 'oa:agents.read'], apis: [action(watch, true)],
  }, `export default { '${watch}': async function* (_,ctx) { yield* ctx.subscribe('${changes}',{}) } }`)
  let releases = 0
  const f = await setup(t, root, [{
    kind: 'feed', api: { ...action(changes), type: 'subscribe', permission: 'oa:agents.read' },
    handle: () => ({ getSnapshot: () => 42, subscribe: () => () => { releases++ } }),
  }])
  await install(listener)
  const { plugins } = await f.connect()
  const stream = plugins.subscribe(watch)
  const reader = stream[Symbol.asyncIterator]()
  assert.deepEqual(await reader.next(), { value: 42, done: false })
  assert.equal(releases, 0)
  await invoke(apiIds.disable, { id: listener })
  assert.equal(releases, 1)
  await stream.release()
  assert.equal(releases, 1)
})

test('revocation releases the caller subscription before its plugin process starts stopping', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const watch = 'oa:user.passive.watch'
  const listener = stage('passive', {
    permissions: ['oa:backend.run', watch, 'oa:agents.read'], apis: [action(watch, true)],
  }, 'export default {}')
  const events: string[] = []
  const changes = 'oa:sample.changes'
  const access = new Access(() => fake().backend, [{
    kind: 'feed', api: { ...action(changes), type: 'subscribe', permission: 'oa:agents.read' },
    handle: () => ({ getSnapshot: () => 42, subscribe: () => () => { events.push('released') } }),
  }], noGrant)
  const service = await pluginService(root, [], access, async ({ service }) => ({
    invoke: async () => assert.fail('unexpected invocation'),
    subscribe: () => service.subscribe(changes, {}),
    async close() { events.push('stopped') },
  }))
  t.after(() => service.close())
  await install(listener)
  const stream = service.subscribe(new AbortController().signal, watch, [{}])
  assert.deepEqual(await stream[Symbol.asyncIterator]().next(), { value: 42, done: false })
  assert.deepEqual(events, [])
  await invoke(apiIds.disable, { id: listener })
  assert.deepEqual(events, ['released', 'stopped'])
  await stream.release()
  assert.deepEqual(events, ['released', 'stopped'])
})

for (const mode of ['disable', 'uninstall', 'dependency']) {
  test(`web ${mode} revokes both idle streams before management replies without a browser release`, async (t) => {
    const { root, stage, install, invoke } = fixture(t)
    const base = stage('base', { backend: undefined }, '')
    const permission = 'oa:agents.read'
    const pluginId = stage('listener', { backend: undefined, requires: [base], permissions: [permission] }, '')
    const feed = 'oa:sample.feed'
    const duplex = 'oa:sample.duplex'
    let closed = 0
    let cancelled = 0
    const received: unknown[] = []
    const f = await setup(t, root, [{
      api: { ...action(feed), type: 'subscribe', permission }, kind: 'feed',
      handle: () => ({ getSnapshot: () => 7, subscribe: () => () => { cancelled++ } }),
    }, {
      api: { ...action(duplex), type: 'duplex', permission }, kind: 'duplex',
      handle: () => ({ receive(value) { received.push(value) }, closed() { closed++ } }),
    }])
    await install(base)
    await install(pluginId)
    const { plugins } = await f.connect()
    const stream = plugins.subscribe(feed, undefined, pluginId)
    const port = plugins.connect(duplex, undefined, pluginId)
    await port.opened
    port.send(10)
    await t.waitFor(() => assert.deepEqual(received, [10]))
    const socket = f.sockets[0]!
    socket.pause()
    try {
      await invoke(mode === 'uninstall' ? apiIds.uninstall : apiIds.disable, { id: mode === 'dependency' ? base : pluginId })
      assert.equal(cancelled, 1)
      assert.equal(closed, 1)
      port.send(11)
    } finally { socket.resume() }
    // Ending without a reason would mean that the other side finished by itself.
    await assert.rejects(port[Symbol.asyncIterator]().next(), { code: 'oa:error.forbidden' })
    await plugins.catalog()
    assert.deepEqual(received, [10])
    await assert.rejects(plugins.invoke(apiIds.history, [], pluginId), { code: 'oa:error.forbidden' })
    await stream.release()
    await port.release()
    assert.equal(cancelled, 1)
    assert.equal(closed, 1)
  })
}

test('only the page can manage the application, even when a plugin was granted that permission', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const permission = 'oa:app.manage'
  const quit = 'oa:app.quit'
  const update = 'oa:app.update'
  const probe = 'oa:user.reader.probe'
  const api = { ...action(quit), type: 'call', permission } as const
  const official = { id: 'oa:example', name: 'Example', version: '1', permissions: [permission], apis: [], contributes: [] }
  const reader = stage('reader', {
    permissions: ['oa:backend.run', probe], apis: [{ ...action(probe), command: ['reader', 'probe'] }],
  }, `export default { '${probe}': async (_,ctx) => {
    try { return await ctx.invoke('${quit}', {}) }
    catch (error) { if (error.code === 'oa:error.forbidden' && error.message === 'Access denied') return 0; throw error }
  } }`)
  let calls = 0
  const f = await setup(t, root, [
    { api, kind: 'own', handle: () => ++calls },
    { api: { ...action(update), type: 'subscribe', permission }, kind: 'feed',
      handle: () => ({ getSnapshot: () => 42, subscribe: () => () => {} }) },
  ], [official])
  await install(reader)
  const { plugins } = await f.connect()
  const denied = { code: 'oa:error.forbidden' }
  for (const plugin of [reader, official.id]) {
    await assert.rejects(plugins.invoke(quit, {}, plugin), denied)
    const blocked = plugins.subscribe(update, {}, plugin)
    await assert.rejects(blocked[Symbol.asyncIterator]().next(), denied)
  }
  assert.equal(await invoke(probe, {}), 0)
  await assert.rejects(invoke(quit, {}), denied)
  assert.equal(await plugins.invoke(quit, {}), 1)
  const stream = plugins.subscribe(update, {})
  assert.equal((await stream[Symbol.asyncIterator]().next()).value, 42)
  await stream.release()
})

test('the live table grants a new capability, and missing permissions and APIs remain visible in settings', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const permission = 'oa:sample.read'
  const api = 'oa:sample.readCount'
  const id = stage('dynamic', { backend: undefined, permissions: [permission] }, '')
  const missing = stage('missing', { backend: undefined, permissions: ['oa:unknown.read'] }, '')
  const absent = stage('absent', { backend: undefined, permissions: ['oa:chat.new', permission], contributes: [
    { kind: 'action', id: 'oa:user.absent.read', point: 'oa:chat.new', api: 'oa:sample.missing' },
  ] }, '')
  const access = new Access(() => fake().backend, [{
    kind: 'own', api: { ...action(api), type: 'call', permission }, handle: () => 41,
  }], noGrant)
  const service = await pluginService(root, [], access, async () => assert.fail('no process'))
  t.after(() => service.close())
  const available = service.settingsCatalog().plugins
  assert.equal(available.length, 3)
  for (const [name, reason] of [[missing, '未知授权：oa:unknown.read'], [absent, '未知接口：oa:sample.missing']] as const) {
    const entry = available.find(item => item.manifest.id === name)!
    assert.equal(entry.state, 'available')
    assert.equal(entry.error, reason)
    await assert.rejects(install(name), { code: 'oa:error.forbidden', message: reason })
  }
  await install(id)
  assert.equal(await service.invoke(new AbortController().signal, api, {}, id), 41)
  await invoke(apiIds.disable, { id })
  await assert.rejects(service.invoke(new AbortController().signal, api, {}, id), { code: 'oa:error.forbidden' })
})

test('web plugins read feed, store and a dependency over the same stream protocol', async (t) => {
  const { root, stage, install, invoke } = fixture(t)
  const permission = 'oa:sample.read'
  const external = 'oa:user.producer.read'
  const producer = stage('producer', {
    permissions: ['oa:backend.run', external], apis: [action(external, true)],
  }, `export default { '${external}': async function* () { yield 1; yield 2; yield 3 } }`)
  const caller = stage('consumer', { backend: undefined, requires: [producer], permissions: [permission, external] }, '')
  const feed = 'oa:sample.updates'
  const store = 'oa:sample.state'
  let version = 0
  const changes = new Set<() => void>()
  const subscribe = (changed: () => void) => { changes.add(changed); return () => { changes.delete(changed) } }
  const seen: unknown[] = []
  const f = await setup(t, root, [
    { kind: 'feed', api: { ...action(feed), type: 'subscribe', permission }, handle(input) {
      seen.push(input)
      return { getSnapshot: () => version, subscribe }
    } },
    { kind: 'store', api: { type: 'subscribe', id: store, summary: 'state', permission, method: 'agentQueue' }, max: 1,
      handle(...args) {
        seen.push(args)
        return { getSnapshot: () => ({ status: 'error', data: null, hasOlder: false, loadingOlder: false,
          pending: new Set([String(version)]), error: Object.assign(new Error('failed'), { code: 'NATIVE', version }) }), subscribe }
      } },
  ])
  await install(producer)
  await install(caller)
  const client = await f.connect(undefined, { [store]: { id: store, kind: 'store', method: 'agentQueue', max: 1 } })
  const frames: string[] = []
  const send = f.sockets[0]!.send.bind(f.sockets[0]!)
  t.mock.method(f.sockets[0]!, 'send', (data: string) => {
    frames.push(JSON.parse(data).type)
    send(data)
  })
  const a = client.plugins.subscribe(feed, {}, caller)
  const b = client.plugins.subscribe(store, ['agent'], caller)
  const c = client.plugins.subscribe(external, {}, caller)
  const [states, queues, events] = [a, b, c].map(stream => stream[Symbol.asyncIterator]())
  for (let i = 0; i < 4; i++) {
    version = i
    for (const update of changes) update()
    assert.deepEqual(await states!.next(), { value: i, done: false })
    const state = (await queues!.next()).value
    assert.equal(state.status, 'error')
    assert.deepEqual(state.pending, new Set([String(i)]))
    assert.ok(state.error instanceof Error)
    assert.equal(state.error.message, 'failed')
    assert.equal(state.error.code, 'NATIVE')
    assert.equal(state.error.version, i)
  }
  assert.deepEqual(seen, [{}, ['agent']])
  for (const value of [1, 2, 3]) assert.deepEqual(await events!.next(), { done: false, value })
  assert.deepEqual(await events!.next(), { done: true, value: undefined })
  assert.deepEqual(frames.slice(0, 3), Array(3).fill('oa:stream.open'))
  await invoke(apiIds.disable, { id: caller })
  assert.equal(changes.size, 0)
  await Promise.all([a.release(), b.release(), c.release()])
})

test('an authenticated command can finish with 32 other sockets still open', async (t) => {
  const { root, invoke } = fixture(t)
  const f = await setup(t, root)
  const { socket } = JSON.parse(readFileSync(join(root, 'run', 'backend.json'), 'utf8'))
  const peers = Array.from({ length: 32 }, () => createConnection(socket))
  try {
    await Promise.all(peers.map(peer => new Promise<void>((resolve, reject) => {
      peer.once('connect', resolve)
      peer.once('error', reject)
    })))
    assert.deepEqual(await invoke(apiIds.history, []), f.history)
  } finally { for (const peer of peers) peer.destroy() }
})

test('用户替换的对话界面也能核对回执，缺少读对话权限的插件不能查', async (t) => {
  const { root, stage, install } = fixture(t)
  const permissions = ['oa:agents.read']
  const reader = stage('reader', { backend: undefined, permissions }, '')
  const blocked = stage('blocked', { backend: undefined, permissions: ['oa:app.read'] }, '')
  const official = { id: 'oa:chat', name: '对话', version: '1', permissions, apis: [], contributes: [] }
  const f = await setup(t, root, [], [official])
  let calls = 0
  f.backend[methods.watchCreation] = () => ({
    async *[Symbol.asyncIterator]() { calls++; yield { kind: 'snapshot', value: null } },
    async release() {},
  })
  await install(reader)
  await install(blocked)
  const { plugins } = await f.connect()
  const request = { kind: 'agent', idempotencyKey: 'key' }
  const first = (caller: string, input = request) =>
    plugins.subscribe(methods.watchCreation, [input], caller)[Symbol.asyncIterator]().next()
  await assert.rejects(first(blocked), { code: 'oa:error.forbidden' })
  await assert.rejects(first(reader, { ...request, kind: 'other' }), { code: 'oa:error.invalid' })
  assert.equal(calls, 0)
  for (const caller of [reader, official.id]) assert.deepEqual((await first(caller)).value, { kind: 'snapshot', value: null })
  assert.equal(calls, 2)
})
