import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PluginFeed, type PluginClient } from '@openatelier/contracts-backend'
import { chatApis, points, type Contribution, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'
import type { ComponentView } from '@openatelier/frontend-canvas'
import { createPluginHost, type Builtin } from '../src/index.ts'
import { RegistrationScope } from '../src/registration.ts'
import { modelForView } from '../src/view.ts'

function record(name: string, contributions: Contribution[], permissions: string[], priority = 0): PluginRecord {
  return {
    manifest: { id: 'oa:user.' + name, name, version: '1.0.0', apis: [], contributes: contributions, permissions },
    kind: 'user', state: 'active', enabled: true, grants: permissions, priority, digest: 'a'.repeat(64),
  }
}

function harness(builtins: Builtin[] = [], apis: PluginCatalog['apis'] = []) {
  const messages: string[] = []
  const host = createPluginHost({ add() { throw new Error('Unexpected model') }, reconnect() {} }, builtins, m => messages.push(m))
  host.attach({
    current: () => undefined, notify: text => messages.push(text),
    open(tab) { messages.push(tab.kind); return tab.id ?? crypto.randomUUID() }, dialog() {}, status() {}, patch() {}, close() {},
  }, () => {})
  const feed = new PluginFeed<PluginCatalog>(() => {})
  const client: PluginClient = {
    connect() { throw new Error('Unexpected duplex') },
    changes: () => feed, async catalog() { throw new Error('Unexpected read') },
    async invoke() { throw new Error('Unexpected write') }, subscribe() { throw new Error('Unexpected subscription') },
  }
  const live = host.connect(client)
  let revision = 0
  return {
    host, messages, client,
    async send(plugins: PluginRecord[], preferences: Record<string, string> = {}) {
      feed.push({ revision: revision++, plugins, apis, preferences })
      await new Promise(resolve => setImmediate(resolve))
    },
    async dispose() { host.dispose(); await live },
  }
}

test('an installed action point controls ordered invocation and disappears with its owner', async () => {
  const test = harness()
  const point = 'oa:user.button.run'
  const button = record('button', [
    { id: 'oa:user.button.open', point: points.bars, kind: 'button', action: point, label: 'Run' },
  ], [points.bars])
  button.manifest.points = [{ id: point, kind: 'action', replaceable: true, mode: 'sequence' }]
  const handler = (name: string) => {
    const plugin = record(name, [{ id: 'oa:user.' + name + '.action', point, kind: 'action', text: name }], [point])
    plugin.manifest.requires = [button.manifest.id]
    return plugin
  }
  const a = handler('a')
  const b = handler('b')
  await test.send([b, button, a], { [point]: b.manifest.id })
  await test.host.dispatch(point)
  assert.deepEqual(test.messages, ['b', 'a'])
  const stale = test.host.at(points.bars)[0]!
  await test.send([a, b])
  assert.equal(test.host.at(points.bars).length, 0)
  test.host.invoke(stale)
  await assert.rejects(test.host.dispatch(point))
  assert.deepEqual(test.messages, ['b', 'a'])
  await test.dispose()
})

test('unapproved contributions stay absent, withdrawal removes stale callbacks and preferences only choose active owners', async () => {
  const test = harness()
  const name = 'oa:user.notes.open'
  const user = record('notes', [{ kind: 'action', id: name, point: points.newChat, text: 'notes' }], [points.newChat])
  await test.send([{ ...user, grants: [] }])
  assert.equal(test.host.at(points.newChat).length, 0)
  await test.send([user])
  await test.host.dispatch(points.newChat)
  assert.deepEqual(test.messages, ['notes'])
  await test.send([{ ...user, enabled: false, state: 'disabled' }], { [points.newChat]: 'oa:user.notes' })
  await assert.rejects(test.host.dispatch(points.newChat))
  await test.dispose()
})

test('revoking a view removes subscriptions and blocks stale model commands but preserves live state', () => {
  const life = new AbortController()
  let listeners = 0
  let sent = 0
  const model = { getSnapshot: () => ({ draft: 'kept' }), send: () => sent++,
    subscribe(_notify: () => void) { listeners++; return () => { listeners-- } }, dispose() { throw new Error('must not dispose') } }
  const view = modelForView(model, ['subscribe', 'getSnapshot', 'send'], life.signal, () => {}, false)
  view.subscribe!(() => {})
  view.send!()
  life.abort()
  assert.throws(() => view.send!())
  assert.equal(view.dispose, undefined)
  assert.equal(sent, 1)
  assert.equal(listeners, 0)
  assert.equal(model.getSnapshot().draft, 'kept')
})

test('a public action consumer is absent without an implementation and comes back without reinstallation', async () => {
  const test = harness()
  const point = 'oa:user.launch.go'
  const owner = record('launch', [{ kind: 'bar', id: 'oa:user.launch.button', point: points.bars, action: point }], [points.bars])
  owner.manifest.points = [{ id: point, kind: 'action', mode: 'first', replaceable: true }]
  const provider = record('provider', [{ kind: 'action', id: 'oa:user.provider.go', point, text: 'done' }], [point])
  provider.manifest.requires = [owner.manifest.id]
  await test.send([owner])
  assert.equal(test.host.at(points.bars).length, 0)
  await test.send([provider, owner])
  assert.equal(test.host.at(points.bars).length, 1)
  await test.send([owner])
  assert.equal(test.host.at(points.bars).length, 0)
  await test.dispose()
})

test('disabled official components are absent on first load and are independently restartable', async () => {
  const manifest = {
    id: 'oa:chat', name: 'Chat', version: '1.0.0', permissions: [], apis: [],
    contributes: [{ id: points.newChat, kind: 'action' as const, point: points.newChat }],
  }
  let starts = 0
  let stops = 0
  const host = createPluginHost({ add() { throw new Error() }, reconnect() {} }, [{
    manifest, activate(ctx) {
      starts++
      ctx.action(points.newChat, () => true)
      return () => { stops++ }
    },
  }])
  const state = (enabled: boolean): PluginCatalog => ({
    revision: 1, apis: [], preferences: {},
    plugins: [{ manifest, priority: 0, kind: 'official', enabled, state: enabled ? 'active' : 'disabled' }],
  })
  host.prepare(state(false))
  assert.equal(starts, 0)
  host.prepare(state(true))
  host.prepare(state(true))
  assert.equal(starts, 1)
  host.prepare(state(false))
  assert.equal(stops, 1)
  await assert.rejects(host.dispatch(points.newChat))
  host.prepare(state(true))
  assert.equal(await host.dispatch(points.newChat), true)
  host.dispose()
  assert.equal(stops, 2)
})

test('frontend retry only reactivates an approved, current, quarantined module', async () => {
  const trial = harness()
  const broken = record('bad', [], ['oa:frontend.run'])
  broken.manifest.frontend = 'frontend.mjs'
  await trial.send([broken])
  const id = broken.manifest.id
  assert.equal(trial.host.failed(id), true)
  assert.equal(trial.messages.length, 1)
  await trial.send([broken])
  assert.equal(trial.messages.length, 1)
  trial.host.retry(id)
  trial.host.retry(id)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(trial.messages.length, 2)
  await trial.send([{ ...broken, enabled: false, state: 'disabled' }])
  assert.equal(trial.host.failed(id), false)
  trial.host.retry(id)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(trial.messages.length, 2)
  await trial.dispose()
})

test('host tiles and search share the manifest icon even when a tab declares another drawing', async () => {
  const trial = harness()
  const name = 'oa:user.notes.note'
  const plugin = record('notes', [{ kind: 'tab', id: name, point: points.tiles, icon: 'general/edit', text: 'note' }], [points.tiles])
  plugin.manifest.icon = { glyph: 'stack-cards', color: 'sky' }
  await trial.send([plugin])
  assert.equal(trial.host.tiles()[0]?.glyph, 'stack-cards')
  assert.equal(trial.host.tiles()[0]?.color, 'sky')
  assert.equal(trial.host.glyph(name), 'stack-cards')
  await trial.dispose()
})

test('menu items inherit their plugin icon unless they specify their own', async () => {
  const trial = harness()
  const plugin = record('notes', [
    { kind: 'menu', id: 'oa:user.notes.open', point: points.canvasMenu, label: 'Open' },
    { kind: 'menu', id: 'oa:user.notes.edit', point: points.canvasMenu, label: 'Edit', icon: 'general/edit' },
  ], [points.canvasMenu])
  plugin.manifest.icon = { glyph: 'stack-cards', color: 'sky' }
  await trial.send([plugin])
  const items = trial.host.menus(points.canvasMenu)
  assert.equal(items.find(item => item.label === 'Open')?.icon, 'stack-cards')
  assert.equal(items.find(item => item.label === 'Edit')?.icon, 'general/edit')
  await trial.dispose()
})

test('nested command groups retain their receiver but cannot outlive their view', () => {
  const life = new AbortController()
  const counter = { value: 0, increment() { return ++this.value } }
  const model = { commands: { counter }, secret() { throw new Error() } }
  const view = modelForView(model, ['commands'], life.signal, assert.fail, false)
  const increment = view.commands!.counter.increment
  assert.equal(increment(), 1)
  assert.deepEqual(Object.keys(view), ['commands'])
  assert.deepEqual(Object.keys(view.commands!.counter), ['increment'])
  life.abort()
  assert.throws(increment, { code: 'oa:error.cancelled' })
  assert.equal(counter.value, 1)
})

test('a user view can change its snapshot copy without changing the model', () => {
  const state = { nested: { value: 'original' } }
  const view = modelForView({ getSnapshot: () => state }, ['getSnapshot'], new AbortController().signal, assert.fail, false)
  const snapshot = view.getSnapshot!()
  snapshot.nested.value = 'edited'
  assert.deepEqual(state, { nested: { value: 'original' } })
})

test('a missing model warns about the saved contents without interpreting the plugin state', async () => {
  const trial = harness()
  const tab = { id: 'one', kind: 'oa:sample' } as const
  const warning = ['这个页签的插件没在运行，关闭会丢掉它存的内容。']
  assert.deepEqual(trial.host.unfinished(tab), [])
  assert.deepEqual(trial.host.unfinished({ ...tab, state: { text: 'unfinished' } }), warning)
  for (const state of [false, 0, '', null, { saved: true }]) {
    assert.deepEqual(trial.host.unfinished({ ...tab, state }), warning)
  }
  await trial.dispose()
})

test('an action needs the destination kind’s new grant even when the tile is installed', async () => {
  const target = { id: 'oa:sample', name: 'Sample', version: '1', permissions: [], apis: [],
    contributes: [{ kind: 'tile' as const, id: 'oa:sample.tile', point: points.tiles, label: 'Sample' }] }
  const official: PluginRecord = { manifest: target, kind: 'official', state: 'active', enabled: true, priority: 0 }
  for (const authorized of [false, true]) {
    const trial = harness([{ manifest: target, activate() {} }])
    const point = 'oa:user.owner.run'
    const plugin = record('owner', [{ id: 'oa:user.owner.go', point, kind: 'action', text: 'open' }],
      authorized ? ['oa:sample.new'] : [])
    plugin.manifest.points = [{ id: point, kind: 'action', replaceable: true, mode: 'first' }]
    await trial.send([official, plugin])
    trial.host.at(point)[0]!.action = ({ open }) => open({ kind: target.id, id: 'sample-tab' })
    if (authorized) assert.equal(await trial.host.dispatch(point), 'sample-tab')
    else await assert.rejects(trial.host.dispatch(point), { code: 'oa:error.forbidden' })
    assert.equal(trial.messages.filter(message => message === target.id).length, authorized ? 1 : 0)
    await trial.dispose()
  }
})

/** Mount one official view whose plugin can be switched off and on again, which replaces the view. */
async function replaceable(t: TestContext, create: (name: string) => ComponentView) {
  const document = { createElement: () => ({ dataset: {}, style: {}, append() {}, remove() {} }) }
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  const manifest = { id: 'oa:sample', name: 'Sample', version: '1', permissions: [], apis: [], contributes: [
    { kind: 'tile' as const, id: 'oa:sample.tile', point: points.tiles },
    { kind: 'view' as const, id: 'oa:sample.view', point: 'oa:sample.view' },
  ] }
  let mounted = 0
  const trial = harness([{ manifest, activate(context) {
    context.view('oa:sample.view', () => create(String(++mounted)))
  } }])
  const send = (enabled: boolean) => trial.send([
    { manifest, kind: 'official', priority: 0, state: enabled ? 'active' : 'disabled', enabled },
  ])
  await send(true)
  const mount = () => trial.host.mount(document.createElement() as HTMLElement, { kind: 'oa:sample', id: 'tab' }, {
    status() {}, update() {}, open() {}, closeSelf() {},
  })
  const view = mount()
  t.after(async () => {
    view.dispose()
    await trial.dispose()
    Reflect.deleteProperty(globalThis, 'document')
  })
  return { view, mount, messages: trial.messages, async replace() { await send(false); await send(true) } }
}

test('a view replaced while its tab is dragged learns of the drag, and the drag ends once', async (t) => {
  const events: string[] = []
  const { view, replace } = await replaceable(t, (name) => {
    const record = (event: string) => () => { events.push(name + ' ' + event) }
    return { onShow: record('show'), onDragStart: record('start'), onDragEnd: record('end'), dispose: record('dispose') }
  })
  view.onShow?.()
  view.onDragStart?.()
  await replace()
  view.onDragEnd?.()
  await replace()
  assert.deepEqual(events, ['1 show', '1 start', '1 dispose', '2 show', '2 start', '2 end', '2 dispose', '3 show'])
})

test('a view replaced while it shows learns the present zoom before it is shown, and one replaced while hidden waits', async (t) => {
  const events: string[] = []
  const { view, replace } = await replaceable(t, name => ({
    onShow() { events.push(name + ' show') }, onZoom(zoom) { events.push(name + ' ' + zoom) }, dispose() {},
  }))
  view.onZoom?.(1)
  view.onShow?.()
  view.onZoom?.(0.5)
  await replace()
  assert.deepEqual(events.splice(0), ['1 1', '1 show', '1 0.5', '2 0.5', '2 show'])
  view.onHide?.()
  await replace()
  assert.deepEqual(events, [])
})

test('a built-in view that fails on every frame is reported once, and again only after it was mounted anew', async (t) => {
  const { view, mount, messages } = await replaceable(t, () => ({ onZoom() { throw new Error('broken') }, dispose() {} }))
  for (let frame = 0; frame < 5; frame++) view.onZoom?.(1)
  assert.deepEqual(messages, ['插件「Sample」已停止'])
  view.dispose()
  const next = mount()
  t.after(() => next.dispose())
  for (let frame = 0; frame < 5; frame++) next.onZoom?.(1)
  assert.deepEqual(messages, ['插件「Sample」已停止', '插件「Sample」已停止'])
})

test('the mounted view can only close its own tab and loses the callback on disposal', (t) => {
  const document = { createElement: () => ({ dataset: {}, style: {}, append() {}, remove() {} }) }
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  const manifest = { id: 'oa:sample', name: 'Sample', version: '1', permissions: [], apis: [], contributes: [
    { kind: 'tile' as const, id: 'oa:sample.tile', point: points.tiles },
    { kind: 'view' as const, id: 'oa:sample.view', point: 'oa:sample.view' },
  ] }
  const close = new Map<string, () => void>()
  const host = createPluginHost({ add: () => assert.fail(), reconnect: assert.fail }, [{ manifest, activate(context) {
    context.view('oa:sample.view', (view) => { close.set(view.tab!.id, view.closeSelf) })
  } }], assert.fail)
  host.prepare({ revision: 1, apis: [], preferences: {}, plugins: [
    { manifest, kind: 'official', priority: 0, state: 'active', enabled: true },
  ] })
  const closed: string[] = []
  const views = ['first', 'second'].map(id => host.mount(document.createElement() as HTMLElement, { kind: 'oa:sample', id }, {
    status() {}, update() {}, open() {}, closeSelf() { closed.push(id) },
  }))
  close.get('second')!()
  assert.deepEqual(closed, ['second'])
  views.forEach(view => view.dispose())
  assert.throws(close.get('first')!, { code: 'oa:error.cancelled' })
  assert.deepEqual(closed, ['second'])
  host.dispose()
})

test('a running view-only plugin needs no model to close, but disabling it protects its saved state', async () => {
  const trial = harness()
  const tab = { kind: 'oa:user.notes.page', id: 'reference', state: { saved: true } } as const
  const plugin = record('notes', [{ kind: 'tab', id: tab.kind, point: points.tiles, text: 'notes' }], [points.tiles])
  await trial.send([plugin])
  assert.deepEqual(trial.host.unfinished(tab), [])
  await trial.send([{ ...plugin, enabled: false, state: 'disabled' }])
  assert.deepEqual(trial.host.unfinished(tab), ['这个页签的插件没在运行，关闭会丢掉它存的内容。'])
  await trial.send([plugin])
  assert.deepEqual(trial.host.unfinished(tab), [])
  assert.deepEqual(tab.state, { saved: true })
  await trial.dispose()
})

test('history keeps native entries and cursors, bootstrap runs only on demand', async () => {
  const calls: unknown[][] = []
  const changes = new PluginFeed<PluginCatalog>(() => {})
  const history = { requestId: 'r', entries: [{ agent: { id: 'chat', workspaceId: 'other' }, project: null }],
    pageInfo: { hasMore: true, nextCursor: 'next', prevCursor: null } }
  const client: PluginClient = {
    changes: () => changes, async catalog() { throw new Error() },
    connect() { throw new Error() }, subscribe() { throw new Error() },
    async invoke(...args) {
      calls.push(args)
      if (args[0] === 'oa:agents.history') return history
      return { instanceId: 'local', workspace: { id: 'default', cwd: '/project' }, status: 'oa:ready' }
    },
  }
  const host = createPluginHost({ add: () => assert.fail(), reconnect: assert.fail }, [], assert.fail)
  const live = host.connect(client)
  const options = { search: 'branch', page: { limit: 200, cursor: 'second' } }
  assert.equal(await host.history(options), history)
  assert.deepEqual(calls, [['oa:agents.history', [options]]])
  assert.equal(await host.instanceId(), 'local')
  assert.deepEqual(calls[1], ['oa:app.bootstrap', {}])
  host.dispose()
  await live
})

for (const kind of ['official', 'user'] as const) {
  test(`only live official models can close tabs without a view: ${kind}`, () => {
    const id = 'oa:user.sample.model'
    const owner = record('sample', [{ id, point: id, kind: 'model' }], [])
    const closed: string[] = []
    const unexpected = () => assert.fail()
    const scope = new RegistrationScope({ ...owner, kind }, {
      client: unexpected, apis: unexpected, report: unexpected,
      connection: { add: unexpected, reconnect: unexpected },
      window: () => ({
        open: unexpected, dialog: unexpected, notify: unexpected, current: unexpected,
        patch: unexpected, status: unexpected, close: ids => closed.push(...ids),
      }),
    })
    let close!: () => void
    scope.activate(context => context.model(id, (_, events) => {
      close = () => events.close(new Set(['first', 'second']))
      return { exposed: [], reconcile() {}, model: () => undefined, dispose() {} }
    }))
    if (kind === 'user') assert.throws(close, { code: 'oa:error.forbidden' })
    else {
      close()
      scope.dispose()
      assert.throws(close, { code: 'oa:error.cancelled' })
    }
    assert.deepEqual(closed, kind === 'user' ? [] : ['first', 'second'])
  })
}

for (const [api, expected] of [[chatApis.history, []], [chatApis.bootstrap, {}]] as const) {
  test(`clicking a declared button with no payload uses the default for ${api.id}`, async (t) => {
    const button = { append() {}, onclick: () => assert.fail('missing click handler') }
    const document = { createElement: (tag: string) => tag === 'button' ? button : { dataset: {}, style: {}, append() {}, remove() {} } }
    Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
    t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
    const trial = harness([], [api])
    t.after(() => trial.dispose())
    const plugin = record('notes', [{ kind: 'tab', id: 'oa:user.notes.page', point: points.tiles, api: api.id }], [points.tiles, api.permission])
    await trial.send([plugin])
    const item = trial.host.at(points.tiles)[0]!
    const calls: unknown[][] = []
    t.mock.method(trial.client, 'invoke', async (...args: unknown[]) => { calls.push(args) })
    const mounted = trial.host.renderExtension(document.createElement('div') as HTMLElement, item)
    button.onclick()
    assert.deepEqual(calls, [[api.id, expected, plugin.manifest.id]])
    mounted.dispose()
  })
}
