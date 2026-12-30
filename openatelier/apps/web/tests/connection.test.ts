/** A controlled bootstrap exercises the page's actual connection lifecycle without an account. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  BackendError, capabilities, methods, PluginFeed, type Backend, type EventsItem, type PluginClient, type ProviderSnapshot,
} from '@openatelier/contracts-backend'
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { canSend, createChatModel, followConnection, selectedProvider, type ChatModel } from '@openatelier/plugin-chat/model'
import { pageApi, PageConnection, watchProviders } from '../src/connection.ts'

function client(cold = true) {
  const lifetime = new AbortController()
  let reads = 0
  function unexpected(): never {
    throw new Error('Unexpected plugin request')
  }
  const defaults = Object.fromEntries(Object.keys(capabilities).map(id =>
    [id, () => { throw new Error(`Unexpected backend call: ${id}`) }] as const,
  )) as Record<keyof Backend, () => never>
  const backend: Backend = {
    ...defaults,
    [methods.bootstrap]: async () => ({
      instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: '/work' },
    }),
    [methods.providers]: async () => {
      const status = ++reads > 1 || !cold ? 'ready' : 'loading'
      return {
        requestId: 'catalog', generatedAt: '2026-01-01T00:00:00.000Z', entries: [
          { provider: 'custom-alpha', enabled: true, status, models: [{ provider: 'custom-alpha', id: 'test-alpha[1m]', label: 'Alpha' }] },
          { provider: 'custom-beta', enabled: true, status, models: [{ provider: 'custom-beta', id: 'test-beta', label: 'Beta' }] },
        ],
      }
    },
  }
  const plugins: PluginClient = {
    catalog: unexpected, changes: unexpected, connect: unexpected,
    invoke(id, input) {
      if (id === methods.bootstrap) assert.deepEqual(input, {})
      const args = id === methods.bootstrap ? [] : input
      assert.ok(Array.isArray(args))
      return Reflect.apply(backend[id as keyof Backend], undefined, args)
    },
    subscribe(id, input) {
      assert.equal(id, methods.watch)
      assert.ok(Array.isArray(input))
      return Reflect.apply(backend[methods.watch], undefined, input)
    },
  }
  return { backend, plugins, files: { upload: unexpected, read: unexpected, readDraft: unexpected }, ended: lifetime.signal, close: () => lifetime.abort(Object.assign(new BackendError('oa:error.disconnected'), { outcome: 'unknown' })), reads: () => reads }
}

function workspace() {
  const page = new PageConnection()
  const admission: { check?: PageConnection['onConnection'] } = {}
  let current: PluginClient | undefined
  page.onConnection = (client, failure) => {
    current = client?.plugins
    return admission.check?.(client, failure)
  }
  const api = pageApi(() => current)
  return { page, admission, follow: (model: ChatModel) => followConnection(model, api, page) }
}

test('initial authentication failure is safe, stays offline and never replays the launch exchange', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { page, follow } = workspace()
  const first = createChatModel()
  await page.open(Promise.reject(new BackendError('oa:error.unauthorized')))
  follow(first)
  t.mock.timers.tick(60_000)
  assert.equal(first.getSnapshot().session.connection, 'oa:offline')
  assert.deepEqual(first.getSnapshot().session.error, { name: 'Error', code: 'oa:error.unauthorized', message: 'Authentication required' })
  const live = client()
  await page.open(Promise.resolve(live))
  assert.equal(first.getSnapshot().session.connection, 'oa:ready')
  assert.equal(live.reads(), 1)
  page.reconnect()
  assert.equal(live.reads(), 1)
  assert.equal(live.ended.aborted, false)
  page.close()
  assert.equal(live.ended.aborted, true)
})

test('a stale refusal cannot supersede a successful handshake or touch a released card', async () => {
  const { page, follow } = workspace()
  const old = createChatModel()
  const release = follow(old)
  const late = Promise.withResolvers<BackendConnection>()
  const stale = page.open(late.promise)
  release()
  await old.dispose()
  const current = createChatModel()
  follow(current)
  const live = client()
  await page.open(Promise.resolve(live))
  late.reject(new BackendError('oa:error.unauthorized'))
  await stale
  assert.equal(old.getSnapshot().session.error, null)
  assert.equal(current.getSnapshot().session.error, null)
  assert.equal(current.getSnapshot().session.connection, 'oa:ready')
  current.commands.composer.setText('retain')
  live.close()
  assert.equal(current.getSnapshot().session.connection, 'oa:offline')
  const replacement = client()
  await page.open(Promise.resolve(replacement))
  assert.equal(current.getSnapshot().session.connection, 'oa:ready')
  assert.equal(current.getSnapshot().composer.text, 'retain')
  assert.equal(replacement.reads(), 1)
  page.close()
})

test('late sockets close and late errors cannot reach a closed page', async () => {
  const { page, follow } = workspace()
  const first = createChatModel()
  follow(first)
  const obsolete = client()
  const opening = page.open(Promise.resolve(obsolete))
  const failed = page.open(Promise.reject(new Error('private diagnostic')))
  page.close()
  await Promise.all([opening, failed])
  assert.ok(obsolete.ended.aborted)
  assert.equal(first.getSnapshot().session.error, null)
})

test('a failed current attempt reaches only the active model and preserves remote details without a stack', async () => {
  const { page, follow } = workspace()
  const first = createChatModel()
  const second = createChatModel()
  const release = follow(first)
  release()
  follow(second)
  await page.open(Promise.reject(Object.assign(new Error('lost'), { code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })))
  assert.equal(first.getSnapshot().session.error, null)
  assert.deepEqual(second.getSnapshot().session.error, { name: 'Error', code: 'DAEMON_CONNECTION_LOST', message: 'lost', outcome: 'unknown' })
  page.close()
})

test('cold availability refreshes only the unsent active card and never creates an agent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { page, follow } = workspace()
  const first = createChatModel()
  const live = client()
  follow(first)
  await page.open(Promise.resolve(live))
  assert.equal(first.getSnapshot().choices.providers?.entries[0]?.status, 'loading')
  t.mock.timers.tick(60_000)
  assert.equal(live.reads(), 1)
  const stream = new PluginFeed<EventsItem>(() => {}, 'watch')
  Object.assign(live.backend, { [methods.watchEvents]: () => stream })
  watchProviders(live, first.receiveProviders)
  stream.push({ kind: 'snapshot', value: { requestId: 'connected', subscriptionId: 'events' } })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(first.getSnapshot().choices.providers?.entries[0]?.status, 'ready')
  assert.equal(first.getSnapshot().session.target, null)
  assert.equal(selectedProvider(first.getSnapshot().choices), 'custom-alpha')
  assert.equal(first.getSnapshot().choices.providers?.entries[0]?.models?.[0]?.id, 'test-alpha[1m]')
  first.commands.choices.setProvider('codex')
  assert.equal(first.getSnapshot().choices.draft.provider, undefined)
  assert.equal(selectedProvider(first.getSnapshot().choices), 'custom-alpha')
  first.commands.choices.setProvider('custom-beta')
  await first.commands.session.refresh()
  assert.equal(first.getSnapshot().choices.draft.provider, 'custom-beta')
  t.mock.timers.tick(60_000)
  assert.equal(live.reads(), 3)
  page.close()
})

test('a superseded refusal is ignored even before the next negotiation resolves', async () => {
  const { page, follow } = workspace()
  const current = createChatModel()
  follow(current)
  const first = Promise.withResolvers<BackendConnection>()
  const next = Promise.withResolvers<BackendConnection>()
  const obsolete = page.open(first.promise)
  const active = page.open(next.promise)
  first.reject(new BackendError('oa:error.unauthorized'))
  await obsolete
  assert.equal(current.getSnapshot().session.error, null)
  next.reject(new BackendError('oa:error.forbidden'))
  await active
  assert.equal(current.getSnapshot().session.error?.code, 'oa:error.forbidden')
  page.close()
})

test('a new card observes a transport loss but never inherits the old draft or its provider subscription', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { page, follow } = workspace()
  const first = createChatModel()
  const live = client()
  const release = follow(first)
  await page.open(Promise.resolve(live))
  first.commands.composer.setText('private draft')
  release()
  await first.dispose()
  t.mock.timers.tick(1000)
  assert.equal(live.reads(), 1)
  assert.ok(!live.ended.aborted)
  live.close()
  const second = createChatModel()
  follow(second)
  assert.equal(second.getSnapshot().composer.text, '')
  assert.deepEqual(second.getSnapshot().session.error, { name: 'Error', code: 'oa:error.disconnected', message: '连接断了', outcome: 'unknown' })
  page.close()
})

test('an expired card reports each 401 and keeps the original target and draft until authenticated', async () => {
  const target = { workspaceId: 'work', agentId: '11480143-7aac-43c6-86df-c71ccba438fb' }
  const { page, follow } = workspace()
  const current = createChatModel({ target })
  follow(current)
  const verified: string[] = []
  function existing() {
    const live = client()
    const get: Backend[typeof methods.get] = async input => {
      const agentId = typeof input === 'string' ? input : input.agentId
      verified.push(agentId)
      return {
        project: null,
        agent: {
          id: agentId, workspaceId: 'work', cwd: '/work', provider: 'custom-beta', model: 'test-beta',
          createdAt: '2026-01-01', updatedAt: '2026-01-01', lastUserMessageAt: null, status: 'idle',
          currentModeId: null, availableModes: [], pendingPermissions: [], persistence: null, title: null, labels: {},
          capabilities: {
            supportsStreaming: true, supportsSessionPersistence: true, supportsDynamicModes: false,
            supportsMcpServers: false, supportsReasoningStream: false, supportsToolInvocations: false,
          },
        },
      }
    }
    const watch: Backend[typeof methods.watch] = () => {
      const ended = Promise.withResolvers<void>()
      return {
        async *[Symbol.asyncIterator]() { await ended.promise },
        async release() { ended.resolve() },
      }
    }
    Object.assign(live.backend, { [methods.get]: get, [methods.watch]: watch })
    return live
  }
  const original = existing()
  await page.open(Promise.resolve(original))
  assert.equal(current.getSnapshot().session.connection, 'oa:ready')
  assert.equal(current.getSnapshot().session.agent?.id, target.agentId)
  current.commands.composer.setText('keep until connected')
  original.close()
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.open(Promise.reject(new BackendError('oa:error.unauthorized')))
    const state = current.getSnapshot()
    assert.equal(state.session.connection, 'oa:offline')
    assert.equal(state.session.error?.message, 'Authentication required')
    assert.deepEqual(state.session.target, target)
    assert.equal(state.composer.text, 'keep until connected')
    assert.equal(canSend(state), false)
  }
  await page.open(Promise.resolve(existing()))
  assert.deepEqual(verified, [target.agentId, target.agentId])
  assert.equal(current.getSnapshot().session.connection, 'oa:ready')
  assert.equal(current.getSnapshot().session.agent?.id, target.agentId)
  assert.equal(current.getSnapshot().session.agent?.provider, 'custom-beta')
  assert.equal(current.getSnapshot().session.error, null)
  assert.equal(current.getSnapshot().composer.text, 'keep until connected')
  page.close()
})

test('one socket delivers connection state to distinct cards and never reattaches a released card', async () => {
  const { page, follow } = workspace()
  const a = createChatModel()
  const b = createChatModel()
  const release = follow(a)
  follow(b)
  const duplicate = () => {}
  const unsubscribe = page.subscribe(duplicate)
  assert.throws(() => page.subscribe(duplicate))
  unsubscribe()
  const first = client()
  await page.open(Promise.resolve(first))
  assert.equal(first.reads(), 2)
  a.commands.composer.setText('one')
  b.commands.composer.setText('two')
  release()
  await a.dispose()
  first.close()
  const second = client()
  await page.open(Promise.resolve(second))
  assert.equal(second.reads(), 1)
  assert.equal(b.getSnapshot().composer.text, 'two')
  assert.equal(a.getSnapshot().composer.text, 'one')
  page.close()
})

test('reconnect obtains the current catalogue before observing existing or newly added cards', async () => {
  const { page, follow, admission } = workspace()
  const chat = createChatModel()
  const release = follow(chat)
  const first = client()
  await page.open(Promise.resolve(first))
  first.close()
  const permit = Promise.withResolvers<void>()
  const live = client()
  admission.check = current => {
    if (!current) return
    return permit.promise.then(() => { release(); return chat.dispose() })
  }
  const opening = page.open(Promise.resolve(live))
  await new Promise(resolve => setImmediate(resolve))
  const added = createChatModel()
  follow(added)
  assert.equal(live.reads(), 0)
  permit.resolve()
  await opening
  assert.equal(live.reads(), 1)
  assert.equal(added.getSnapshot().session.connection, 'oa:ready')
  assert.equal(chat.getSnapshot().session.connection, 'oa:offline')
  page.close()
})

test('a failed catalogue can be retried on the live socket without duplicating model attachment', async () => {
  const { page, follow, admission } = workspace()
  const live = client()
  const card = createChatModel()
  follow(card)
  let attempts = 0
  admission.check = async current => {
    if (current && !attempts++) throw new BackendError('oa:error.unavailable')
  }
  await page.open(Promise.resolve(live))
  assert.equal(live.reads(), 0)
  assert.equal(card.getSnapshot().session.error?.code, 'oa:error.unavailable')
  page.reconnect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(card.getSnapshot().session.connection, 'oa:ready')
  assert.equal(live.reads(), 1)
  page.reconnect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(live.reads(), 1)
  page.close()
})

test('a superseded pending catalogue cannot authorize the next socket', async () => {
  const { page, follow, admission } = workspace()
  follow(createChatModel())
  const a = client()
  const b = client()
  const first = Promise.withResolvers<void>()
  const next = Promise.withResolvers<void>()
  admission.check = current => current === a ? first.promise : current === b ? next.promise : undefined
  const earlier = page.open(Promise.resolve(a))
  await new Promise(resolve => setImmediate(resolve))
  a.close()
  const later = page.open(Promise.resolve(b))
  first.resolve()
  await earlier
  assert.equal(a.reads() + b.reads(), 0)
  next.resolve()
  await later
  assert.equal(b.reads(), 1)
  page.close()
})

function service(name: string) {
  return {
    async invoke(...args: unknown[]) {
      assert.deepEqual(args, ['oa:app.quit', {}])
      return name
    },
    subscribe(...args: unknown[]) {
      assert.deepEqual(args, ['oa:app.update', { scope: 'all' }])
      const stream = new PluginFeed<string>(() => {})
      stream.push(name)
      return stream
    },
  }
}

test('the shell keeps a page-only API across disconnect and replacement of the backend', async () => {
  let current: ReturnType<typeof service> | undefined = service('first')
  const { invoke, subscribe } = pageApi(() => current)
  async function check(name: string) {
    assert.equal(await invoke('oa:app.quit', {}), name)
    const stream = subscribe('oa:app.update', { scope: 'all' })
    assert.equal((await stream[Symbol.asyncIterator]().next()).value, name)
    await stream.release()
  }
  await check('first')
  current = undefined
  await assert.rejects(invoke('oa:app.quit', {}), { code: 'oa:error.offline' })
  assert.throws(() => subscribe('oa:app.update'), { code: 'oa:error.offline' })
  current = service('second')
  await check('second')
})

test('a page publishes only admission status and never duplicates a live result', async () => {
  const page = new PageConnection()
  const live = client()
  const changes: unknown[] = []
  const listener = (...args: unknown[]) => { changes.push(args) }
  const off = page.subscribe(listener)
  assert.throws(() => page.subscribe(listener))
  assert.equal(page.online, false)
  await page.open(Promise.resolve(live))
  assert.equal(page.online, true)
  page.reconnect()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(changes, [[true, undefined]])
  assert.equal(live.reads(), 0)
  off()
  page.close()
  assert.equal(page.online, false)
  assert.equal(changes.length, 1)
})

function retryPage(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  Object.assign(globalThis, { location: new URL('http://127.0.0.1:42321/') })
  t.after(() => { Reflect.deleteProperty(globalThis, 'location') })
  const { page, follow } = workspace()
  t.after(() => page.close())
  let status = 503
  const post = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status }))
  async function tick(ms: number) {
    t.mock.timers.tick(ms)
    await new Promise<void>(resolve => setImmediate(resolve))
    return post.mock.callCount()
  }
  return { page, follow, tick, respond(code: number) { status = code } }
}

test('a disconnected page keeps backing off for over ten minutes and resets only after recovery', async t => {
  const { page, tick } = retryPage(t)
  const first = client()
  await page.open(Promise.resolve(first))
  first.close()
  let attempts = 0
  for (const delay of [1500, 3000, 6000, 12000, 24000, ...Array(20).fill(30000)]) {
    assert.equal(await tick(delay - 1), attempts)
    assert.equal(await tick(1), ++attempts)
  }
  const recovered = client()
  await page.open(Promise.resolve(recovered))
  page.wake()
  assert.equal(await tick(60_000), attempts)
  recovered.close()
  assert.equal(await tick(1499), attempts)
  assert.equal(await tick(1), ++attempts)
  page.close()
  page.wake()
  assert.equal(await tick(60_000), attempts)
})

test('waking or clicking skips the wait once, and a refused session requires an explicit retry', async t => {
  const { page, tick, respond } = retryPage(t)
  await page.open(Promise.reject(new BackendError('oa:error.timeout')))
  page.wake()
  page.wake()
  assert.equal(await tick(0), 1)
  assert.equal(await tick(1500), 1)
  respond(401)
  page.reconnect()
  assert.equal(await tick(0), 2)
  page.wake()
  assert.equal(await tick(60_000), 2)
  page.reconnect()
  assert.equal(await tick(0), 3)
  assert.equal(await tick(60_000), 3)
})

test('workspace admission retries on the same socket until refused, then releases it and stops', async t => {
  const { page, tick } = retryPage(t)
  const live = client()
  const failures: (string | undefined)[] = []
  page.onConnection = (current, failure) => {
    if (!current) return void failures.push(failure?.code)
    assert.equal(current, live)
    throw new BackendError(failures.length ? 'oa:error.forbidden' : 'oa:error.unavailable')
  }
  await page.open(Promise.resolve(live))
  assert.equal(await tick(1499), 0)
  assert.equal(live.ended.aborted, false)
  assert.equal(await tick(1), 0)
  assert.equal(live.ended.aborted, true)
  page.wake()
  assert.equal(await tick(60_000), 0)
  assert.deepEqual(failures, ['oa:error.unavailable', 'oa:error.forbidden'])
})

test('a refused HTTP handshake stays stopped when the page wakes up', async t => {
  const { page, tick, respond } = retryPage(t)
  const failures: (string | undefined)[] = []
  page.onConnection = (_, failure) => { failures.push(failure?.code) }
  for (const status of [401, 403, 404]) {
    respond(status)
    page.reconnect()
    await tick(0)
    assert.equal(page.retrying, false)
    page.wake()
    assert.equal(await tick(60_000), failures.length)
  }
  assert.deepEqual(failures, ['oa:error.unauthorized', 'oa:error.forbidden', 'oa:error.rejected'])
})

test('a lost first reply survives editing offline and reconnecting without another create', async t => {
  const { page, tick, follow } = retryPage(t)
  const chat = createChatModel({ text: 'first draft' })
  follow(chat)
  const reply = Promise.withResolvers<never>()
  const create = t.mock.fn(() => reply.promise)
  function socket() {
    const live = client(false)
    Object.assign(live.backend, { [methods.create]: create })
    return live
  }
  const first = socket()
  await page.open(Promise.resolve(first))
  await tick(1500)
  const sending = chat.commands.composer.send()
  assert.equal(create.mock.callCount(), 1)
  first.close()
  chat.commands.composer.setText('edited offline')
  assert.equal(canSend(chat.getSnapshot()), false)
  await chat.commands.composer.send()
  await tick(1500)
  await page.open(Promise.resolve(socket()))
  reply.reject(new BackendError('oa:error.timeout'))
  await sending
  await tick(1500)
  assert.equal(chat.getSnapshot().composer.text, 'edited offline')
  assert.ok(chat.getSnapshot().composer.unchecked)
  assert.equal(canSend(chat.getSnapshot()), true)
  assert.equal(create.mock.callCount(), 1)
  await chat.dispose()
})

test('每窗只订提供方事件，原样转交变更，连接关闭后无迟到通知', async (t) => {
  const c = client()
  t.after(c.close)
  const calls: unknown[] = []
  const released = t.mock.fn()
  const stream = new PluginFeed<EventsItem>(released, 'watch')
  const backend: Backend = { ...c.backend, [methods.watchEvents](...args) { calls.push(args); return stream } }
  const seen: unknown[] = []
  const stop = watchProviders({ ...c, backend }, value => seen.push(value))
  const payload = { cwd: '/project', entries: [], subscriptionId: 'updates', generatedAt: '2026-01-01T00:00:00.000Z' }
  const message: EventsItem = { kind: 'update', value: { type: 'providers_snapshot_update', payload } }
  stream.push(message)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [[['providers_snapshot_update']]])
  assert.equal(seen[0], payload)
  c.close()
  stream.push(message)
  await new Promise(resolve => setImmediate(resolve))
  stop()
  assert.deepEqual(seen, [payload])
  assert.equal(released.mock.callCount(), 1)
})

test('a new subscription supplies each window its own full catalog without clearing a draft or replaying a send', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  const alpha = { provider: 'alpha', enabled: true, status: 'ready' as const, models: [
    { provider: 'alpha', id: 'large', label: 'Large', thinkingOptions: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }] },
  ] }
  const beta = { ...alpha, provider: 'beta' }
  const initial: ProviderSnapshot = { entries: [alpha], requestId: 'first', cwd: '/work', generatedAt: '2026-01-01T00:00:00.000Z' }
  async function open(hostId: string) {
    const live = client()
    const streams: PluginFeed<EventsItem>[] = []
    let catalog = initial
    let reads = 0
    const get: Backend[typeof methods.providers] = async options => {
      assert.equal(options?.cwd, '/work')
      reads++
      return catalog
    }
    const watch = () => {
      const feed = new PluginFeed<EventsItem>(() => {}, 'watch')
      streams.push(feed)
      return feed
    }
    Object.assign(live.backend, { [methods.providers]: get, [methods.watchEvents]: watch })
    const attachment = { type: 'uploaded_file' as const, id: 'u', fileName: 'a.txt', path: '/uploads/u', size: 2, mimeType: 'text/plain' }
    const chat = createChatModel({ hostId, text: 'draft', attachments: [attachment] })
    t.after(chat.dispose)
    t.after(live.close)
    const other = createChatModel({ hostId })
    t.after(other.dispose)
    watchProviders(live, item => { chat.receiveProviders(item); other.receiveProviders(item) })
    await chat.connect(live.plugins)
    await other.connect(live.plugins)
    await chat.commands.choices.setModel!('alpha', 'large')
    await chat.commands.choices.setThinkingOption!('high')
    const { composer, choices } = chat.getSnapshot()
    async function reconnect(entries: ProviderSnapshot['entries']) {
      streams.at(-1)!.end()
      await settle()
      t.mock.timers.tick(1500)
      const before = reads
      catalog = { ...initial, entries }
      streams.at(-1)!.push({ kind: 'snapshot', value: { requestId: 'connected', subscriptionId: 'events' } })
      await settle()
      assert.equal(reads, before + 1)
      assert.deepEqual(other.getSnapshot().choices.providers?.entries, entries)
      assert.deepEqual(chat.getSnapshot().choices.providers?.entries, entries)
      assert.equal(chat.getSnapshot().composer, composer)
      assert.deepEqual(chat.getSnapshot().choices.draft, choices.draft)
    }
    return { chat, reconnect, choices, current: () => chat.getSnapshot().choices }
  }
  const a = await open('local')
  const b = await open('local')
  const remote = await open('remote')
  // Lose the first subscription before its acknowledgement. No change event is sent while disconnected.
  await a.reconnect([beta, alpha])
  assert.deepEqual(a.current().selection, { provider: 'alpha', model: 'large', thinkingOptionId: 'high' })
  assert.deepEqual(b.current().providers, initial)
  await b.reconnect([beta, alpha])
  assert.deepEqual(b.current().selection, a.current().selection)
  const changes: unknown[] = []
  const off = a.chat.subscribe(() => changes.push([a.current().selection, !!a.current().opening]))
  await a.reconnect([beta, alpha])
  off()
  for (const change of changes) assert.deepEqual(change, [a.choices.selection, true])
  await a.reconnect([beta])
  assert.deepEqual(a.current().selection, a.choices.selection)
  assert.equal(a.current().error, null)
  assert.ok(canSend(a.chat.getSnapshot()))
  assert.deepEqual(remote.current().providers, initial)
  assert.deepEqual(b.current().selection, b.choices.selection)
  await a.reconnect([alpha])
  assert.deepEqual(a.current().selection, a.choices.selection)
  assert.ok(canSend(a.chat.getSnapshot()))
  await a.reconnect([beta])
  await b.reconnect([beta])
  await b.chat.commands.choices.setModel!('beta', 'large')
  a.chat.reconcile({ text: 'draft', ...b.current().draft })
  assert.equal(a.current().selection?.provider, 'beta')
  assert.equal(a.current().error, null)
  assert.ok(canSend(a.chat.getSnapshot()))
})
