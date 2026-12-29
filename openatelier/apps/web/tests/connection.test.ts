/** A controlled bootstrap exercises the page's actual connection lifecycle without an account. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, methods, PluginFeed, type Backend } from '@openatelier/contracts-backend'
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { createChatModel } from '@openatelier/plugin-chat/model'
import { pageApi, PageConnection } from '../src/connection.ts'

function client() {
  const lifetime = new AbortController()
  let reads = 0
  function unexpected(): never {
    throw new Error('Only bootstrap is allowed')
  }
  const backend: Backend = {
    [methods.history]: unexpected, [methods.loadLayout]: unexpected, [methods.saveLayout]: unexpected,
    [methods.bootstrap]: async () => ({
      instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: '/work' },
      providers: [
        { id: 'custom-alpha', family: 'claude', model: 'test-alpha[1m]', available: ++reads > 1 },
        { id: 'custom-beta', family: 'codex', model: 'test-beta', available: reads > 1 },
      ],
    }),
    [methods.get]: unexpected, [methods.watch]: unexpected, [methods.fetch]: unexpected,
    [methods.create]: unexpected, [methods.send]: unexpected, [methods.cancel]: unexpected,
    [methods.respond]: unexpected,
  }
  const plugins = { catalog: unexpected, changes: unexpected, subscribe: unexpected, connect: unexpected, invoke: unexpected }
  return { backend, plugins, ended: lifetime.signal, close: () => lifetime.abort(), reads: () => reads }
}

test('initial authentication failure is safe, stays offline and never replays the launch exchange', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = createChatModel()
  await page.open(Promise.reject(new BackendError('oa:error.unauthorized')))
  page.add(first)
  t.mock.timers.tick(60_000)
  assert.equal(first.getSnapshot().connection, 'oa:offline')
  assert.deepEqual(first.getSnapshot().error, { code: 'oa:error.unauthorized', message: 'Authentication required' })
  const live = client()
  await page.open(Promise.resolve(live))
  assert.equal(first.getSnapshot().connection, 'oa:ready')
  assert.equal(live.reads(), 1)
  page.reconnect()
  assert.equal(live.reads(), 2)
  assert.equal(live.ended.aborted, false)
  page.close()
  assert.equal(live.ended.aborted, true)
})

test('a stale refusal cannot supersede a successful handshake or touch a released card', async () => {
  const page = new PageConnection()
  const old = createChatModel()
  const release = page.add(old)
  const late = Promise.withResolvers<BackendConnection>()
  const stale = page.open(late.promise)
  release()
  await old.dispose()
  const current = createChatModel()
  page.add(current)
  const live = client()
  await page.open(Promise.resolve(live))
  late.reject(new BackendError('oa:error.unauthorized'))
  await stale
  assert.equal(old.getSnapshot().error, null)
  assert.equal(current.getSnapshot().error, null)
  assert.equal(current.getSnapshot().connection, 'oa:ready')
  current.setDraft('retain')
  live.close()
  assert.equal(current.getSnapshot().connection, 'oa:offline')
  const replacement = client()
  await page.open(Promise.resolve(replacement))
  assert.equal(current.getSnapshot().connection, 'oa:ready')
  assert.equal(current.getSnapshot().draft, 'retain')
  assert.equal(replacement.reads(), 1)
  page.close()
})

test('late sockets close and late errors cannot reach a closed page', async () => {
  const page = new PageConnection()
  const first = createChatModel()
  page.add(first)
  const obsolete = client()
  const opening = page.open(Promise.resolve(obsolete))
  const failed = page.open(Promise.reject(new Error('private diagnostic')))
  page.close()
  await Promise.all([opening, failed])
  assert.ok(obsolete.ended.aborted)
  assert.equal(first.getSnapshot().error, null)
})

test('a failed current attempt reaches only the active model and strips private diagnostics', async () => {
  const page = new PageConnection()
  const first = createChatModel()
  const second = createChatModel()
  const release = page.add(first)
  release()
  page.add(second)
  await page.open(Promise.reject(new Error('private diagnostic')))
  assert.equal(first.getSnapshot().error, null)
  assert.deepEqual(second.getSnapshot().error, { code: 'oa:error.internal', message: 'Internal service error' })
  page.close()
})

test('cold availability refreshes only the unsent active card and never creates an agent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = createChatModel()
  const live = client()
  page.add(first)
  await page.open(Promise.resolve(live))
  assert.equal(first.getSnapshot().bootstrap?.providers[0]?.available, false)
  t.mock.timers.tick(500)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(first.getSnapshot().bootstrap?.providers[0]?.available, true)
  assert.equal(first.getSnapshot().target, null)
  assert.equal(first.getSnapshot().provider, 'custom-alpha')
  assert.equal(first.getSnapshot().bootstrap?.providers[0]?.model, 'test-alpha[1m]')
  first.setProvider('codex')
  assert.equal(first.getSnapshot().provider, 'custom-alpha')
  first.setProvider('custom-beta')
  await first.refresh()
  assert.equal(first.getSnapshot().provider, 'custom-beta')
  t.mock.timers.tick(60_000)
  assert.equal(live.reads(), 3)
  page.close()
})

test('a superseded refusal is ignored even before the next negotiation resolves', async () => {
  const page = new PageConnection()
  const current = createChatModel()
  page.add(current)
  const first = Promise.withResolvers<BackendConnection>()
  const next = Promise.withResolvers<BackendConnection>()
  const obsolete = page.open(first.promise)
  const active = page.open(next.promise)
  first.reject(new BackendError('oa:error.unauthorized'))
  await obsolete
  assert.equal(current.getSnapshot().error, null)
  next.reject(new BackendError('oa:error.forbidden'))
  await active
  assert.equal(current.getSnapshot().error?.code, 'oa:error.forbidden')
  page.close()
})

test('a new card observes a transport loss but never inherits the old draft or its provider timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = createChatModel()
  const live = client()
  const release = page.add(first)
  await page.open(Promise.resolve(live))
  first.setDraft('private draft')
  release()
  await first.dispose()
  t.mock.timers.tick(1000)
  assert.equal(live.reads(), 1)
  assert.ok(!live.ended.aborted)
  live.close()
  const second = createChatModel()
  page.add(second)
  assert.equal(second.getSnapshot().draft, '')
  assert.equal(second.getSnapshot().error?.code, 'oa:error.offline')
  page.close()
})

test('an expired card reports each 401 and keeps the original target and draft until authenticated', async () => {
  const target = { instanceId: 'instance', workspaceId: 'work', agentId: '11480143-7aac-43c6-86df-c71ccba438fb' }
  const page = new PageConnection()
  const current = createChatModel({ target })
  page.add(current)
  const verified: string[] = []
  function existing() {
    const live = client()
    live.backend[methods.get] = async ({ agentId }) => {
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
    live.backend[methods.watch] = () => {
      const ended = Promise.withResolvers<void>()
      return {
        async *[Symbol.asyncIterator]() { await ended.promise },
        async release() { ended.resolve() },
      }
    }
    return live
  }
  const original = existing()
  await page.open(Promise.resolve(original))
  assert.equal(current.getSnapshot().connection, 'oa:ready')
  assert.equal(current.getSnapshot().agent?.id, target.agentId)
  current.setDraft('keep until connected')
  original.close()
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.open(Promise.reject(new BackendError('oa:error.unauthorized')))
    const state = current.getSnapshot()
    assert.equal(state.connection, 'oa:offline')
    assert.equal(state.error?.message, 'Authentication required')
    assert.deepEqual(state.target, target)
    assert.equal(state.draft, 'keep until connected')
    assert.equal(state.canSend, false)
  }
  await page.open(Promise.resolve(existing()))
  assert.deepEqual(verified, [target.agentId, target.agentId])
  assert.equal(current.getSnapshot().connection, 'oa:ready')
  assert.equal(current.getSnapshot().agent?.id, target.agentId)
  assert.equal(current.getSnapshot().provider, 'custom-beta')
  assert.equal(current.getSnapshot().error, null)
  assert.equal(current.getSnapshot().draft, 'keep until connected')
  page.close()
})

test('one socket delivers connection state to distinct cards and never reattaches a released card', async () => {
  const page = new PageConnection()
  const a = createChatModel()
  const b = createChatModel()
  const release = page.add(a)
  page.add(b)
  assert.throws(() => page.add(b))
  const first = client()
  await page.open(Promise.resolve(first))
  assert.equal(first.reads(), 2)
  a.setDraft('one')
  b.setDraft('two')
  release()
  await a.dispose()
  first.close()
  const second = client()
  await page.open(Promise.resolve(second))
  assert.equal(second.reads(), 1)
  assert.equal(b.getSnapshot().draft, 'two')
  assert.equal(a.getSnapshot().draft, 'one')
  page.close()
})

test('reconnect obtains the current catalogue before observing existing or newly added cards', async () => {
  const page = new PageConnection()
  const chat = createChatModel()
  const release = page.add(chat)
  const first = client()
  await page.open(Promise.resolve(first))
  first.close()
  const admission = Promise.withResolvers<void>()
  const live = client()
  page.onConnection = current => {
    if (!current) return
    return admission.promise.then(() => { release(); return chat.dispose() })
  }
  const opening = page.open(Promise.resolve(live))
  await new Promise(resolve => setImmediate(resolve))
  const added = createChatModel()
  page.add(added)
  assert.equal(live.reads(), 0)
  admission.resolve()
  await opening
  assert.equal(live.reads(), 1)
  assert.equal(added.getSnapshot().connection, 'oa:ready')
  assert.equal(chat.getSnapshot().connection, 'oa:offline')
  page.close()
})

test('a failed catalogue can be retried on the live socket without duplicating model attachment', async () => {
  const page = new PageConnection()
  const live = client()
  const card = createChatModel()
  page.add(card)
  let attempts = 0
  page.onConnection = async current => {
    if (current && !attempts++) throw new BackendError('oa:error.unavailable')
  }
  await page.open(Promise.resolve(live))
  assert.equal(live.reads(), 0)
  assert.equal(card.getSnapshot().error?.code, 'oa:error.unavailable')
  page.reconnect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(card.getSnapshot().connection, 'oa:ready')
  assert.equal(live.reads(), 1)
  page.reconnect()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(live.reads(), 1)
  page.close()
})

test('a superseded pending catalogue cannot authorize the next socket', async () => {
  const page = new PageConnection()
  page.add(createChatModel())
  const a = client()
  const b = client()
  const first = Promise.withResolvers<void>()
  const next = Promise.withResolvers<void>()
  page.onConnection = current => current === a ? first.promise : current === b ? next.promise : undefined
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
