import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PluginFeed, type PluginClient, type ReadingPosition } from '@openatelier/contracts-backend'
import { chatApis, points, type Contribution, type PluginCatalog, type PluginRecord } from '@openatelier/contracts-plugin'
import type { ComponentView } from '@openatelier/frontend-canvas'
import { createPluginHost, type Builtin, type ModelContext } from '../src/index.ts'
import { RegistrationScope } from '../src/registration.ts'
import type { PluginWindow, Surfaces } from '../src/types.ts'
import { modelForView } from '../src/view.ts'

function record(name: string, contributions: Contribution[], permissions: string[], priority = 0): PluginRecord {
  return {
    manifest: { id: 'oa:user.' + name, name, version: '1.0.0', apis: [], contributes: contributions, permissions },
    kind: 'user', state: 'active', enabled: true, grants: permissions, priority, digest: 'a'.repeat(64),
  }
}

const unused = () => assert.fail()
const surfaces: Surfaces = { at: unused, broken: unused, starting: unused, retry: unused, subscribe: unused, mount: unused, layer: unused }

function harness(builtins: Builtin[] = [], apis: PluginCatalog['apis'] = [], window: Partial<PluginWindow> = {}) {
  const messages: string[] = []
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect() {} }, builtins, m => messages.push(m))
  host.attach({
    current: () => undefined, notify: text => messages.push(text),
    open(tab) { messages.push(tab.kind); return tab.id ?? crypto.randomUUID() },
    dialog() {}, layer: unused, status() {}, async saved() {}, patch() {}, close() {}, ...window,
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
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect() {} }, [{
    manifest, activate(ctx) {
      starts++
      ctx.action(points.newChat, () => true)
      return () => { stops++ }
    },
  }])
  const state = (isKnown: boolean): PluginCatalog => ({
    revision: 1, apis: [], preferences: {},
    plugins: isKnown ? [{ manifest, priority: 0, kind: 'official', enabled: true, state: 'active' }] : [],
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

/** Node has no reportError. A browser hands it to the error listeners of the page. */
function reported(t: TestContext) {
  const errors: unknown[] = []
  Object.defineProperty(globalThis, 'reportError', { value: (error: unknown) => errors.push(error), configurable: true })
  t.after(() => { Reflect.deleteProperty(globalThis, 'reportError') })
  return errors
}

test('an official plugin that fails to start stops alone, says so once, and starts again on request', async (t) => {
  const errors = reported(t)
  const official = (id: string, point: string) => ({
    id, name: id, version: '1.0.0', permissions: [], apis: [], contributes: [{ id: point, kind: 'action' as const, point }],
  })
  const broken = official('oa:broken', 'oa:broken.new')
  const chat = official('oa:chat', points.newChat)
  let isRepaired = false
  let starts = 0
  const trial = harness([
    { manifest: broken, activate(ctx) {
      starts++
      if (!isRepaired) throw new Error('cannot start')
      ctx.action('oa:broken.new', () => 'broken')
    } },
    { manifest: chat, activate(ctx) { ctx.action(points.newChat, () => 'chat') } },
  ])
  const records = [broken, chat].map((manifest): PluginRecord =>
    ({ manifest, kind: 'official', priority: 0, enabled: true, state: 'active' }))
  try {
    trial.host.prepare({ revision: 0, apis: [], preferences: {}, plugins: records })
    assert.equal(await trial.host.dispatch(points.newChat), 'chat')
    await trial.send(records)
    await trial.send(records)
    assert.equal(starts, 1)
    assert.equal(trial.host.failed('oa:broken'), true)
    assert.deepEqual(trial.messages, ['插件「oa:broken」已停止'])
    await assert.rejects(trial.host.dispatch('oa:broken.new'))
    isRepaired = true
    trial.host.retry('oa:broken')
    assert.equal(await trial.host.dispatch('oa:broken.new'), 'broken')
    assert.equal(trial.host.failed('oa:broken'), false)
    assert.equal(starts, 2)
    isRepaired = false
    await trial.send(records.filter(item => item.manifest !== broken))
    await trial.send(records)
    assert.equal(starts, 3)
    assert.equal(trial.host.failed('oa:broken'), true)
    assert.deepEqual(errors.map(String), ['Error: cannot start', 'Error: cannot start'])
  } finally { await trial.dispose() }
})

test('a plugin that needs an official one starts once that one has been retried', async (t) => {
  reported(t)
  let isRepaired = false
  const manifest = { id: 'oa:broken', name: 'broken', version: '1.0.0', permissions: [], apis: [], contributes: [] }
  const trial = harness([{ manifest, activate() { if (!isRepaired) throw new Error('cannot start') } }])
  const user = record('notes', [{ id: 'oa:user.notes.page', kind: 'tab', point: points.tiles, text: 'notes' }], [points.tiles])
  user.manifest.requires = [manifest.id]
  try {
    await trial.send([{ manifest, kind: 'official', priority: 0, enabled: true, state: 'active' }, user])
    assert.equal(trial.host.tiles().length, 0)
    isRepaired = true
    trial.host.retry(manifest.id)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(trial.host.tiles().map(tile => tile.kind), ['oa:user.notes.page'])
  } finally { await trial.dispose() }
})

test('only a public built-in fills a surface: it mounts what others registered, knows what is missing and hears of changes', async (t) => {
  const document = { createElement: () => ({ dataset: {}, style: {}, append() {}, remove() {} }) }
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
  const descriptor = (id: string): PluginRecord['manifest'] => ({
    id, name: id, version: '1.0.0', apis: [], permissions: [],
    contributes: [{ id: id + '.page', kind: 'settings', point: points.settings }],
  })
  let host: Surfaces | undefined
  let isBroken = false
  let marks = 0
  const seen: unknown[] = []
  const page = descriptor('oa:gallery')
  const trial = harness([
    { public: true, manifest: { ...descriptor('oa:frame'), contributes: [] }, activate(ctx) { host = ctx.surfaces } },
    { manifest: page, activate(ctx) {
      assert.equal(ctx.surfaces, undefined)
      ctx.mark('oa:gallery.page', (show) => {
        marks++
        show({ text: '1', title: '1 个插件出错', tone: 'bad' })
        return () => { marks-- }
      })
      ctx.view('oa:gallery.page', ({ page: given, settings }) => {
        seen.push(given?.current(), settings)
        if (isBroken) throw new Error('cannot draw')
      })
    } },
  ])
  const official: PluginRecord = { manifest: page, kind: 'official', enabled: true, priority: 0, state: 'active' }
  const user = (id: string, state: PluginRecord['state']): PluginRecord => ({
    manifest: { ...descriptor(id), permissions: [points.settings] }, kind: 'user', enabled: false, priority: 0, state,
    digest: 'a'.repeat(64), grants: [points.settings],
  })
  const root: HTMLElement = Object.create(document.createElement())
  const given = { page: {
    subscribe: unused, scroller: root,
    current: () => 'oa:gallery.page.first', show: unused, onShow: unused, pageOf: unused, failed: unused,
  } }
  try {
    await trial.send([official, user('oa:user.notes', 'disabled'), user('oa:user.fault', 'failed')])
    const surface = host!
    let changes = 0
    const stop = surface.subscribe(() => { changes++ })
    const [item] = surface.at(points.settings)
    assert.equal(item?.owner, page.id)
    const unmark = item.mark!((mark) => { seen.push(mark?.text) })
    unmark()
    assert.equal(marks, 0)
    surface.mount(root, item, given).dispose()
    assert.deepEqual(seen, ['1', 'oa:gallery.page.first', undefined])
    isBroken = true
    assert.throws(() => surface.mount(root, item, given), /cannot draw/)
    assert.equal(trial.host.failed(page.id), false)
    assert.deepEqual(surface.broken().map(entry => entry.manifest.id), ['oa:user.fault'])

    await trial.send([user('oa:user.fault', 'stopped')])
    assert.equal(changes > 0, true)
    assert.throws(() => surface.mount(root, item, given), { code: 'oa:error.cancelled' })
    assert.equal(surface.retry(page.id), false)
    trial.host.disconnect()
    assert.deepEqual(surface.broken().map(entry => entry.manifest.id), ['oa:user.fault'])
    stop()
  } finally { await trial.dispose() }
})

test('what the window contributes itself is public and leaves with the window', () => {
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect() {} }, [], assert.fail)
  const window: PluginWindow = {
    current: () => undefined, notify: assert.fail, open: assert.fail, dialog: unused, layer: unused,
    close() {}, patch() {}, status() {}, async saved() {},
  }
  let stops = 0
  const own = { manifest: {
    id: 'oa:canvas', name: '画布', version: '1.0.0', apis: [], permissions: [],
    contributes: [{ id: 'oa:canvas.design', kind: 'settings' as const, point: points.settings }],
  }, activate: () => () => { stops++ } }
  const detach = host.attach(window, () => {}, [own])
  assert.deepEqual(host.at(points.settings).map(item => item.plugin.record.kind), ['public'])
  detach()
  assert.equal(host.at(points.settings).length, 0)
  assert.equal(stops, 1)
  assert.throws(() => host.attach(window, () => {}, [own, own]), { code: 'oa:error.conflict' })
  assert.equal(host.at(points.settings).length, 0)
  host.attach(window, () => {}, [own])
  assert.equal(host.at(points.settings).length, 1)
  host.dispose()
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
  assert.deepEqual(trial.host.unfinished({ ...tab, state: { value: null } }), warning)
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

/** Mount one official view whose plugin can leave and return, which replaces the view. */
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
  const send = (...plugins: PluginRecord[]) => trial.send(plugins)
  const record: PluginRecord = { manifest, kind: 'official', priority: 0, state: 'active', enabled: true }
  await send(record)
  const mount = () => trial.host.mount(document.createElement() as HTMLElement, { kind: 'oa:sample', id: 'tab' }, {
    status() {}, update() {}, open() {}, closeSelf() {},
  })
  const view = mount()
  t.after(async () => {
    view.dispose()
    await trial.dispose()
    Reflect.deleteProperty(globalThis, 'document')
  })
  return { view, mount, messages: trial.messages, async replace() { await send(); await send(record) } }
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
  const readers = new Map<string, (position?: ReadingPosition) => void>()
  const positions: unknown[] = []
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect: assert.fail }, [{ manifest, activate(context) {
    context.view('oa:sample.view', (view) => { close.set(view.tab!.id, view.closeSelf); readers.set(view.tab!.id, view.read) })
  } }], assert.fail)
  host.prepare({ revision: 1, apis: [], preferences: {}, plugins: [
    { manifest, kind: 'official', priority: 0, state: 'active', enabled: true },
  ] })
  const closed: string[] = []
  const views = ['first', 'second'].map(id => host.mount(document.createElement() as HTMLElement, { kind: 'oa:sample', id }, {
    status() {}, update(patch) { positions.push([id, patch]) }, open() {}, closeSelf() { closed.push(id) },
  }))
  const position = { row: 'e/33', offset: -23.5, words: { block: 2, char: 40 } }
  readers.get('first')!(position)
  position.offset = 0
  position.words.char = 0
  readers.get('first')!({ row: 'e/6', offset: NaN })
  readers.get('first')!({ row: 'e/6', offset: 0, words: { block: -1, char: 0 } })
  readers.get('second')!()
  assert.deepEqual(positions, [
    ['first', { reading: { row: 'e/33', offset: -23.5, words: { block: 2, char: 40 } } }], ['second', { reading: undefined }],
  ])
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

test('history keeps native entries and cursors, and needs no bootstrap', async () => {
  const calls: unknown[][] = []
  const changes = new PluginFeed<PluginCatalog>(() => {})
  const history = { requestId: 'r', entries: [{ agent: { id: 'chat', workspaceId: 'other' }, project: null }],
    pageInfo: { hasMore: true, nextCursor: 'next', prevCursor: null } }
  const client: PluginClient = {
    changes: () => changes, async catalog() { throw new Error() },
    connect() { throw new Error() }, subscribe() { throw new Error() },
    async invoke(...args) {
      calls.push(args)
      return history
    },
  }
  const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect: assert.fail }, [], assert.fail)
  const live = host.connect(client)
  const options = { search: 'branch', page: { limit: 200, cursor: 'second' } }
  assert.equal(await host.history(options), history)
  assert.deepEqual(calls, [['oa:agents.history', [options]]])
  host.dispose()
  await live
})

test('用户插件即使带着已登记的贡献也不能接管别家模型点', (t) => {
  const id = 'oa:user.notes.model'
  const owner = record('notes', [{ id, point: 'oa:user.notesExtra.chat.model', kind: 'model' }], [])
  const unexpected = () => assert.fail()
  const scope = new RegistrationScope(owner, {
    client: unexpected, apis: unexpected, report: unexpected, window: unexpected, kind: unexpected, surfaces,
    connection: { online: false, subscribe: unexpected, reconnect: unexpected },
  })
  t.after(() => scope.dispose())
  const factory = t.mock.fn(() => ({ exposed: [], reconcile() {}, model: () => undefined, dispose() {} }))
  assert.throws(() => scope.activate(context => context.model(id, factory)), { code: 'oa:error.forbidden' })
  assert.equal(factory.mock.callCount(), 0)
})

for (const kind of ['official', 'user'] as const) {
  test(`模型只能更改自己这种页签，撤销后不能继续操作或接收连接状态 ${kind}`, async () => {
    const tabKind = kind === 'official' ? 'oa:sample' : 'oa:user.sample.chat'
    const id = tabKind + '.model'
    const owner = record('sample', [{ id, point: id, kind: 'model' }], [])
    if (kind === 'official') owner.manifest.id = tabKind
    const calls: unknown[] = []
    let tabs: { id: string; kind: `oa:${string}` }[] = ['first', 'second'].map(id => ({ id, kind: tabKind }))
    const unexpected = () => assert.fail()
    const scope = new RegistrationScope({ ...owner, kind }, {
      client: unexpected, apis: unexpected, report: unexpected, surfaces,
      kind: id => id === 'other' ? 'oa:else' : tabs.find(tab => tab.id === id)?.kind,
      connection: {
        online: true, reconnect: () => calls.push('retry'),
        subscribe(listener) { listener(true); return () => calls.push('stop') },
      },
      window: () => ({
        open: unexpected, dialog: unexpected, layer: unexpected, notify: unexpected, current: unexpected,
        patch: (ids, data) => calls.push([[...ids], data]),
        status: (ids, ...fields) => calls.push([[...ids], ...fields]), close: ids => calls.push([...ids]),
        saved: async () => { calls.push('saved') },
      }),
    })
    let bound!: ModelContext
    scope.activate(context => context.model(id, (services) => {
      bound = services
      return { exposed: [], reconcile() {}, model: () => undefined, dispose() {} }
    }))
    const { connection, events } = bound
    assert.deepEqual(Object.keys(connection).sort(), ['online', 'reconnect', 'subscribe'])
    assert.equal(connection.online, true)
    connection.subscribe((online) => { calls.push(online) })
    connection.reconnect()
    const own = new Set(['first', 'second'])
    const mixed = new Set(['first', 'other'])
    const forbidden = { code: 'oa:error.forbidden' }
    assert.throws(() => events.close(mixed), forbidden)
    assert.throws(() => events.patch(mixed, { name: 'bad' }), forbidden)
    assert.throws(() => events.status(mixed, 'bad', 'bad'), forbidden)
    for (const key of ['id', 'kind', 'hostId', 'reading']) {
      assert.throws(() => events.patch(own, { [key]: 'other' }), forbidden)
    }
    events.patch(own, { name: 'saved' })
    events.status(own, 'title', 'busy')
    events.close(own)
    await events.saved()
    tabs = []
    assert.throws(() => events.close(own), forbidden)
    scope.dispose()
    assert.throws(() => events.close(own), { code: 'oa:error.cancelled' })
    await assert.rejects(events.saved(), { code: 'oa:error.cancelled' })
    assert.throws(() => connection.reconnect(), { code: 'oa:error.cancelled' })
    assert.deepEqual(calls, [true, 'retry', [[...own], { name: 'saved' }], [[...own], 'title', 'busy'], [...own], 'saved', 'stop'])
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

test('公共终端入口把最近目录的订阅和选择结果交到打开动作', async (t) => {
  const id = 'oa:terminal'
  const manifest = { id, name: '终端', version: '1', apis: [], permissions: [] }
  const row = { group: '~', label: '项目', value: '/home/项目', icon: 'lucide/folder' }
  const stop = t.mock.fn()
  const opened: unknown[] = []
  const core: Builtin = {
    public: true,
    manifest: { ...manifest, contributes: [
      { id: id + '.tile', kind: 'tile', point: points.tiles, action: id + '.new' },
      { id: id + '.new', kind: 'action', point: id + '.new' },
    ] },
    activate(context) {
      context.tile(id + '.tile', { color: 'graphite', choices: {
        title: '最近使用的目录', placeholder: '搜目录',
        subscribe(update) { update([row]); return stop },
      } })
      context.action(id + '.new', ({ input }) => { opened.push(input) })
    },
  }
  const view: Builtin = {
    manifest: { ...manifest, contributes: [{ id: id + '.view', point: id + '.view', kind: 'view', text: 'render' }] },
    activate() {},
  }
  const trial = harness([core, view])
  t.after(() => trial.dispose())
  await trial.send([{ manifest: view.manifest, enabled: true, kind: 'official', priority: 0, state: 'active' }])
  const tile = trial.host.tiles().find(item => item.kind === id)
  assert.ok(tile?.choices)
  assert.equal(tile.choices.title, '最近使用的目录')
  assert.equal(tile.choices.placeholder, '搜目录')
  const release = tile.choices.subscribe((rows) => {
    assert.deepEqual(rows, [row])
    tile.activate?.({ id: 'tab', kind: 'oa:grid' }, rows[0]!.value)
  })
  assert.deepEqual(opened, [row.value])
  release()
  assert.equal(stop.mock.callCount(), 1)
})

test('a public model and its entry survive a disabled view and require both grants on its replacement', async () => {
  let starts = 0
  let stops = 0
  const id = 'oa:terminal'
  const grants = [id + '.read', id + '.write']
  const point = id + '.view'
  const manifest = { id, name: '终端', version: '1', apis: [], permissions: grants }
  const core: Builtin = {
    public: true,
    manifest: { ...manifest, contributes: [
      { id: id + '.tile', kind: 'tile', point: points.tiles, action: id + '.new' },
      { id: id + '.new', kind: 'action', point: id + '.new' },
      { id: id + '.model', kind: 'model', point: id + '.model' },
    ] },
    activate(ctx) {
      ctx.action(id + '.new', ({ open }) => open({ kind: id }))
      ctx.model(id + '.model', () => {
        starts++
        return { exposed: [], model: () => ({}), reconcile() {}, dispose() { stops++ } }
      })
    },
  }
  const view: Builtin = {
    manifest: { ...manifest, contributes: [{ id: point, point, kind: 'view', text: 'render' }] },
    activate() {},
  }
  const trial = harness([core, view])
  const official: PluginRecord = { manifest: view.manifest, enabled: true, kind: 'official', priority: 0, state: 'active' }
  const replacement = (permissions: string[]) => record('display', [
    { id: 'oa:user.display.panel', point, kind: 'view', text: 'render' },
  ], [point, ...permissions])
  try {
    await trial.send([])
    assert.equal(trial.host.tiles().length, 0)
    for (const grant of grants) {
      await trial.send([replacement([grant])])
      assert.equal(trial.host.at(point).length, 0)
      assert.equal(trial.host.tiles().length, 0)
      await trial.send([])
    }
    await trial.send([replacement(grants)])
    assert.deepEqual(trial.host.tiles().map(tile => tile.kind), [id])
    await trial.host.dispatch(id + '.new')
    assert.deepEqual(trial.messages, [id])
    await trial.send([official])
    assert.equal(trial.host.tiles().length, 1)
    await trial.send([])
    assert.equal(trial.host.tiles().length, 0)
    assert.equal(starts, 1)
    assert.equal(stops, 0)
  } finally { await trial.dispose() }
  assert.equal(stops, 1)
})

test('对话卡的用户界面少声明一项权限就拿不到页签命令；普通动作不能指定打开哪段对话', async (t) => {
  const document = { createElement: () => ({ dataset: {}, style: {}, append() {}, remove() {} }) }
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true })
  const kind = 'oa:chat'
  const grants = ['oa:app.read', 'oa:agents.read', 'oa:agents.write']
  const manifest = { id: kind, name: '对话', version: '1', apis: [], permissions: grants, contributes: [
    { kind: 'tile' as const, id: 'oa:chat.tile', point: points.tiles },
    { kind: 'model' as const, id: points.chatModel, point: points.chatModel },
    { kind: 'view' as const, id: points.chatView, point: points.chatView },
  ] }
  const received: unknown[] = []
  const show = () => (received.push('official'), { dispose() {} })
  const commands = { hostId: 'h' }
  const requests: object[] = []
  const trial = harness([{ manifest, activate(context) {
    context.model(points.chatModel, () => ({ exposed: [], model: () => ({}), reconcile() {}, dispose() {} }))
    context.view(points.chatView, show)
  } }], [], { open(request) { requests.push(request); return 'opened' }, chat: () => commands as never })
  t.after(async () => {
    await trial.dispose()
    Reflect.deleteProperty(globalThis, 'document')
  })
  const official: PluginRecord = { manifest, kind: 'official', state: 'active', enabled: true, priority: 0 }
  const tab = { id: 'tab', kind, hostId: 'h' } as const
  const events = { status() {}, update() {}, open() {}, closeSelf() {} }
  for (const [round, missing] of [undefined, ...grants].entries()) {
    const user = record('talk', [{ id: 'oa:user.talk.view', kind: 'view', point: points.chatView, text: 'x' }],
      [points.chatView, ...grants.filter(grant => grant !== missing)])
    user.digest = String(round).repeat(64)
    await trial.send([official, user], { [points.chatView]: 'oa:user.talk.view' })
    const entry = trial.host.at(points.chatView)[0]!
    assert.equal(entry.owner, 'oa:user.talk')
    entry.view = context => (received.push(context.chat), { dispose() {} })
    const view = trial.host.mount(document.createElement() as HTMLElement, tab, events)
    view.dispose()
    assert.equal(received.at(-1) === commands, !missing, 'without ' + missing)
  }
  const user = record('owner', [{ id: 'oa:user.owner.go', kind: 'action', point: 'oa:user.owner.run', text: 'open' }], ['oa:chat.new'])
  user.manifest.points = [{ id: 'oa:user.owner.run', kind: 'action', replaceable: true, mode: 'first' }]
  await trial.send([official, user])
  const run = (request: object) => {
    trial.host.at('oa:user.owner.run')[0]!.action = ({ open }) => open({ kind, ...request })
    return trial.host.dispatch('oa:user.owner.run', { tab })
  }
  assert.equal(await run({}), 'opened')
  await assert.rejects(run({ target: { agentId: 'any' } }), { code: 'oa:error.forbidden' })
  assert.deepEqual(requests.map(request => 'target' in request), [false])
})
