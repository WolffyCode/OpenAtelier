import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { apiIds, apiWire, parseCatalog, publicManifest, type PluginManifest } from '@openatelier/contracts-plugin'
import { fake, setup } from './fixture.ts'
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
    apis: [action(count), action(changes, true), action(bad)],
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
    apis: [action(result)],
  }, `export default { '${result}': async (_,ctx) => {
    const summary=await ctx.invoke('${apiIds.bootstrap}',{})
    let total=summary.providers.length
    for(const name of ['${apiIds.disable}','${apiIds.history}']) {
      try { await ctx.invoke(name,name==='oa:plugins.disable'?{id:'oa:user.reader'}:{}) }
      catch(e) { if (e.message==='oa:error.forbidden') total++ }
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
    source: () => ({ getSnapshot: () => 42, subscribe: () => () => { releases++ } }),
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
  const access = new Access(fake().backend, [{
    kind: 'feed', api: { ...action(changes), type: 'subscribe', permission: 'oa:agents.read' },
    source: () => ({ getSnapshot: () => 42, subscribe: () => () => { events.push('released') } }),
  }])
  const service = await pluginService(root, [], access, async ({ service }) => ({
    invoke: async () => assert.fail('unexpected invocation'),
    subscribe: () => service.subscribe(changes, {}),
    async close() { events.push('stopped') },
  }))
  t.after(() => service.close())
  await install(listener)
  const stream = service.subscribe(watch, {})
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
      source: () => ({ getSnapshot: () => 7, subscribe: () => () => { cancelled++ } }),
    }, {
      api: { ...action(duplex), type: 'duplex', permission }, kind: 'duplex',
      open: () => ({ receive(value) { received.push(value) }, closed() { closed++ } }),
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
    await assert.rejects(plugins.invoke(apiIds.history, {}, pluginId), { code: 'oa:error.forbidden' })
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
  const saved = publicManifest.apis
  const api = { ...action(quit), type: 'call', permission } as const
  publicManifest.apis = [...saved, api]
  t.after(() => { publicManifest.apis = saved })
  const reader = stage('reader', {
    permissions: ['oa:backend.run', permission, probe], apis: [action(probe)],
  }, `export default { '${probe}': async (_,ctx) => {
    try { return await ctx.invoke('${quit}', {}) }
    catch (error) { if (error.message === 'oa:error.forbidden') return 0; throw error }
  } }`)
  let calls = 0
  const f = await setup(t, root, [
    { api, kind: 'own', call: () => ++calls },
    { api: { ...action(update), type: 'subscribe', permission }, kind: 'feed',
      source: () => ({ getSnapshot: () => 42, subscribe: () => () => {} }) },
  ])
  await install(reader)
  const { plugins } = await f.connect()
  const denied = { code: 'oa:error.forbidden' }
  await assert.rejects(plugins.invoke(quit, {}, reader), denied)
  const blocked = plugins.subscribe(update, {}, reader)
  await assert.rejects(blocked[Symbol.asyncIterator]().next(), denied)
  assert.equal(await invoke(probe, {}), 0)
  await assert.rejects(invoke(quit, {}), denied)
  assert.equal(await plugins.invoke(quit, {}), 1)
  const stream = plugins.subscribe(update, {})
  assert.equal((await stream[Symbol.asyncIterator]().next()).value, 42)
  await stream.release()
})
