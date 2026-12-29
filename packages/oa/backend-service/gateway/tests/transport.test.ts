/** End-to-end behavior of the browser client and loopback gateway. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, methods, type CreateInput } from '@openatelier/contracts-backend'
import { a, b, first, observation, page, setup, snapshot, text, update } from './fixture.ts'

const create: CreateInput = {
  agentId: a, initialPrompt: text, provider: 'codex', workspaceId: 'work', idempotencyKey: 'create', clientMessageId: 'first',
}
const denied = { code: 'oa:error.forbidden' }

test('one create, native observation and history, queued follow-up, permission and explicit stop', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  assert.deepEqual(await backend[methods.create](create), snapshot(a))
  const options = { cursors: { [a]: { epoch: 'epoch', seq: 4 } } }
  const watch = backend[methods.watch]([a], options)
  const iterator = watch[Symbol.asyncIterator]()
  assert.deepEqual((await iterator.next()).value, first(a))
  assert.deepEqual((await iterator.next()).value, update(a))
  assert.deepEqual(await backend[methods.fetch](a, page), await f.backend[methods.fetch](a, page))
  assert.deepEqual(await backend[methods.send](a, text, { messageId: 'second' }), { deliveryStatus: 'queued', messageId: 'second' })
  assert.deepEqual(await backend[methods.respond](a, 'permission', { behavior: 'deny' }),
    { agentId: a, requestId: 'permission', resolution: { behavior: 'deny' } })
  await Promise.all([watch.release(), watch.release()])
  await f.watches[0]!.released
  assert.equal(f.watches[0]!.count(), 1)
  assert.deepEqual(f.calls, [
    [methods.create, create], [methods.watch, a, options], [methods.send, a, text, { messageId: 'second' }],
    [methods.respond, a, 'permission', { behavior: 'deny' }],
  ])
  assert.equal(await backend[methods.cancel](a), undefined)
  assert.deepEqual(f.calls.at(-1), [methods.cancel, a])
})

test('a peer needs its own ready summary and proof of the selected agent, even on session reuse', async (t) => {
  const f = await setup(t)
  const one = await f.connect()
  await assert.rejects(one.backend[methods.get]({ agentId: a }), denied)
  await one.backend[methods.bootstrap]()
  await one.backend[methods.get]({ agentId: a })
  const two = await f.connect(f.gateway.origin)
  await two.backend[methods.bootstrap]()
  await assert.rejects(two.backend[methods.cancel](a), denied)
  await assert.rejects(two.backend[methods.send](a, text, { messageId: 'x' }), denied)
  await assert.rejects(two.backend[methods.respond](a, 'request', { behavior: 'allow' }), denied)
  await assert.rejects(two.backend[methods.fetch](a, page), denied)
  await assert.rejects(two.backend[methods.watch]([a])[Symbol.asyncIterator]().next(), denied)
  assert.equal(f.calls.length, 0)
  await two.backend[methods.get]({ agentId: b })
  const old = one.backend[methods.watch]([a])
  const other = two.backend[methods.watch]([b])
  const second = other[Symbol.asyncIterator]()
  assert.deepEqual((await old[Symbol.asyncIterator]().next()).value, first(a))
  assert.deepEqual((await second.next()).value, first(b))
  await old.release()
  await f.watches[0]!.released
  assert.equal(f.watches[1]!.count(), 0)
  await one.backend[methods.get]({ agentId: b })
  const current = one.backend[methods.watch]([b])
  assert.deepEqual((await current[Symbol.asyncIterator]().next()).value, first(b))
  one.close()
  await f.watches[2]!.released
  assert.deepEqual((await second.next()).value, update(b))
  assert.equal(f.watches[1]!.count(), 0)
  await f.gateway.close()
  assert.equal(f.watches[1]!.count(), 1)
  assert.equal(f.calls.some(([name]) => name === methods.cancel), false)
})

test('scope, provider, agent and returned page cannot be substituted', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await assert.rejects(backend[methods.create]({ ...create, workspaceId: 'other' }), denied)
  await assert.rejects(backend[methods.create]({ ...create, provider: 'claude' }), { code: 'oa:error.unavailable' })
  f.backend[methods.get] = async () => ({ agent: snapshot(b), project: null })
  await assert.rejects(backend[methods.get]({ agentId: a }), denied)
  f.backend[methods.get] = async () => ({ agent: { ...snapshot(a), workspaceId: 'other' }, project: null })
  await assert.rejects(backend[methods.get]({ agentId: a }), denied)
  await assert.rejects(backend[methods.cancel](a), denied)
  assert.equal(f.calls.length, 0)
  await backend[methods.create](create)
  const fetch = f.backend[methods.fetch]
  f.backend[methods.fetch] = (_, options) => fetch(b, options)
  await assert.rejects(backend[methods.fetch](a, page), denied)
  f.summary.workspace!.id = 'changed'
  await assert.rejects(backend[methods.cancel](a), denied)
  f.summary.workspace!.id = 'work'
  f.summary.instanceId = 'changed'
  await assert.rejects(backend[methods.cancel](a), denied)
  const refreshed = await f.connect(f.gateway.origin)
  await assert.rejects(refreshed.backend[methods.bootstrap](), denied)
  assert.deepEqual(f.calls, [[methods.create, create]])
})

test('wrong stream scope and update before snapshot end only the offending stream', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  for (const [items, code] of [
    [[first(b)], 'oa:error.forbidden'], [[update(a)], 'oa:error.invalid'],
    [[first(a), update(b)], 'oa:error.forbidden'],
  ] as const) {
    const source = observation([...items])
    f.backend[methods.watch] = () => source.watch
    const stream = backend[methods.watch]([a])
    await assert.rejects(async () => {
      for await (const item of stream) assert.deepEqual(item, first(a))
    }, { code })
    assert.equal(source.count(), 1)
  }
})

test('lost write receipt is unconfirmed, unsent writes are offline and reconnect replays nothing', async (t) => {
  const f = await setup(t)
  const one = await f.connect()
  await one.backend[methods.bootstrap]()
  const started = Promise.withResolvers<void>()
  const receipt = Promise.withResolvers<ReturnType<typeof snapshot>>()
  let count = 0
  f.backend[methods.create] = () => {
    count++
    started.resolve()
    return receipt.promise
  }
  const request = one.backend[methods.create](create)
  await started.promise
  f.sockets[0]!.terminate()
  await assert.rejects(request, { code: 'oa:error.unconfirmed' })
  assert.ok(one.ended.aborted)
  await assert.rejects(one.backend[methods.create](create), { code: 'oa:error.offline' })
  const next = await f.connect(f.gateway.origin)
  await next.backend[methods.bootstrap]()
  receipt.resolve(snapshot(a))
  await assert.rejects(next.backend[methods.cancel](a), denied)
  assert.deepEqual((await next.backend[methods.get]({ agentId: a }))?.agent, snapshot(a))
  assert.equal(count, 1)
})

test('disconnect during authorization prevents later dispatch, backend failures stay public', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  f.backend[methods.get] = async () => { throw new Error('private') }
  await assert.rejects(backend[methods.get]({ agentId: a }), { code: 'oa:error.internal', message: 'Internal service error' })
  f.backend[methods.get] = async () => { throw new BackendError('oa:error.rejected') }
  await assert.rejects(backend[methods.get]({ agentId: a }), { code: 'oa:error.rejected' })
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<typeof f.summary>()
  f.backend[methods.bootstrap] = () => {
    started.resolve()
    return ready.promise
  }
  const result = assert.rejects(backend[methods.create](create), { code: 'oa:error.unconfirmed' })
  await started.promise
  await f.gateway.close()
  ready.resolve(f.summary)
  await result
  assert.equal(f.calls.length, 0)
})

test('closing during authorization prevents a late open without blocking subsequent calls', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<typeof f.summary>()
  const summary = f.backend[methods.bootstrap]
  f.backend[methods.bootstrap] = () => {
    started.resolve()
    return ready.promise
  }
  const watch = backend[methods.watch]([a])
  await started.promise
  await watch.release()
  f.backend[methods.bootstrap] = summary
  await backend[methods.bootstrap]()
  ready.resolve(f.summary)
  await backend[methods.bootstrap]()
  assert.equal(f.watches.length, 0)
})

test('shutdown waits for an in-progress release and never stops the agent', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  const source = observation([first(a)])
  const drain = Promise.withResolvers<void>()
  f.backend[methods.watch] = () => ({
    ...source.watch,
    async release() {
      await source.watch.release()
      await drain.promise
    },
  })
  const watch = backend[methods.watch]([a])
  await watch[Symbol.asyncIterator]().next()
  await watch.release()
  await source.released
  let closed = false
  const shutdown = f.gateway.close().then(() => { closed = true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(closed, false)
  drain.resolve()
  await shutdown
  assert.equal(source.count(), 1)
  assert.equal(f.calls.length, 0)
})

test('the authenticated scope pins selected identities and never substitutes a base adapter', async (t) => {
  const f = await setup(t)
  const selected = { id: 'example-chat', family: 'claude', model: 'example[1m]', available: true } as const
  f.summary.providers = [selected]
  const { backend } = await f.connect()
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  for (const provider of ['claude', 'other']) {
    await assert.rejects(backend[methods.create]({ ...create, provider }), { code: 'oa:error.unavailable' })
  }
  assert.equal(f.calls.length, 0)
  await assert.rejects(backend[methods.get]({ agentId: a }), denied)
  const input = { ...create, provider: selected.id }
  await assert.rejects(backend[methods.create](input), denied)
  const agent = { ...snapshot(a), provider: selected.id, model: selected.model }
  f.backend[methods.create] = async () => agent
  assert.deepEqual(await backend[methods.create](input), agent)
  f.summary.providers = [{ ...selected, available: false }]
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  for (const patch of [{ id: 'replacement' }, { family: 'codex' as const }, { model: 'different' }]) {
    f.summary.providers = [{ ...selected, ...patch }]
    await assert.rejects(backend[methods.send](a, text, { messageId: 'never' }), denied)
  }
})

test('layout and history use the authenticated workspace and never grant agent access', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await assert.rejects(backend[methods.history](), denied)
  await assert.rejects(backend[methods.loadLayout](), denied)
  await backend[methods.bootstrap]()
  const initial = await backend[methods.loadLayout]()
  assert.deepEqual(initial, { revision: 0, layout: null })
  const save = { ...initial, layout: JSON.stringify({ active: 'home', draft: 'dsh:demo' }) }
  const write = t.mock.method(f.backend, methods.saveLayout)
  for (const extra of [{ workspaceId: 'another' }, { instanceId: 'another' }]) {
    await assert.rejects(backend[methods.saveLayout]({ ...save, ...extra }), { code: 'oa:error.invalid' })
  }
  assert.equal(write.mock.callCount(), 0)
  assert.deepEqual(await backend[methods.saveLayout](save), { ...save, revision: 1 })
  assert.deepEqual(await backend[methods.history](), { agents: [{ id: a, title: null, provider: 'codex' }] })
  await assert.rejects(backend[methods.cancel](a), denied)
  const load = f.backend[methods.loadLayout]
  f.backend[methods.loadLayout] = async () => ({ ...initial, workspaceId: 'another' })
  await assert.rejects(backend[methods.loadLayout](), { code: 'oa:error.invalid' })
  f.backend[methods.loadLayout] = load
  f.backend[methods.bootstrap] = async () => { throw new Error('offline') }
  assert.deepEqual(await backend[methods.loadLayout](), initial)
  f.backend[methods.bootstrap] = async () => f.summary
  f.backend[methods.history] = async () => ({ agents: [{ id: a, title: null, provider: 'claude' }] })
  await assert.rejects(backend[methods.history](), denied)
})
