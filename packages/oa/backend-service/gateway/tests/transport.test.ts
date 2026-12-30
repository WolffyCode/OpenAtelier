/** End-to-end behavior of the browser client and loopback gateway. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, methods, type Args } from '@openatelier/contracts-backend'
import { a, b, first, observation, page, setup, snapshot, text, update } from './fixture.ts'

const create: Args<typeof methods.create>[0] = {
  agentId: a, initialPrompt: text, provider: 'codex', workspaceId: 'work', idempotencyKey: 'create', clientMessageId: 'first',
}
const lost = { code: 'oa:error.disconnected', outcome: 'unknown' }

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

test('authenticated peers can call before bootstrap and still own separate observations', async (t) => {
  const f = await setup(t)
  const one = await f.connect()
  assert.deepEqual(await one.backend[methods.get]({ agentId: a }), { agent: snapshot(a), project: null })
  await one.backend[methods.bootstrap]()
  await one.backend[methods.get]({ agentId: a })
  const two = await f.connect(f.gateway.origin)
  assert.equal(await two.backend[methods.cancel](a), undefined)
  assert.deepEqual(await two.backend[methods.send](a, text, { messageId: 'x' }), { deliveryStatus: 'queued', messageId: 'x' })
  assert.deepEqual(await two.backend[methods.respond](a, 'request', { behavior: 'allow' }),
    { agentId: a, requestId: 'request', resolution: { behavior: 'allow' } })
  assert.deepEqual(await two.backend[methods.fetch](a, page), await f.backend[methods.fetch](a, page))
  const beforeLookup = two.backend[methods.watch]([a])
  assert.deepEqual(await beforeLookup[Symbol.asyncIterator]().next(), { done: false, value: first(a) })
  await beforeLookup.release()
  await f.watches[0]!.released
  assert.equal(f.watches[0]!.count(), 1)
  assert.deepEqual(f.calls, [[methods.cancel, a], [methods.send, a, text, { messageId: 'x' }],
    [methods.respond, a, 'request', { behavior: 'allow' }], [methods.watch, a, undefined]])
  await two.backend[methods.get]({ agentId: b })
  const old = one.backend[methods.watch]([a])
  assert.deepEqual((await old[Symbol.asyncIterator]().next()).value, first(a))
  const other = two.backend[methods.watch]([b])
  const second = other[Symbol.asyncIterator]()
  assert.deepEqual((await second.next()).value, first(b))
  await old.release()
  await f.watches[1]!.released
  assert.equal(f.watches[2]!.count(), 0)
  await one.backend[methods.get]({ agentId: b })
  const current = one.backend[methods.watch]([b])
  assert.deepEqual((await current[Symbol.asyncIterator]().next()).value, first(b))
  one.close()
  await f.watches[3]!.released
  assert.deepEqual((await second.next()).value, update(b))
  assert.equal(f.watches[2]!.count(), 0)
  await f.gateway.close()
  assert.equal(f.watches[2]!.count(), 1)
  assert.equal(f.calls.filter(([name]) => name === methods.cancel).length, 1)
})

test('native identities and pages are not filtered against the startup workspace or provider', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  const other = { ...create, workspaceId: 'other' }
  const claude = { ...create, provider: 'claude' }
  assert.deepEqual(await backend[methods.create](other), snapshot(a))
  assert.deepEqual(await backend[methods.create](claude), snapshot(a))
  for (const agent of [snapshot(b), { ...snapshot(a), workspaceId: 'other' }]) {
    f.backend[methods.get] = async () => ({ agent, project: null })
    assert.deepEqual(await backend[methods.get]({ agentId: a }), { agent, project: null })
  }
  assert.equal(await backend[methods.cancel](a), undefined)
  assert.deepEqual(f.calls, [[methods.create, other], [methods.create, claude], [methods.cancel, a]])
  await backend[methods.create](create)
  const fetch = f.backend[methods.fetch]
  f.backend[methods.fetch] = (_, options) => fetch(b, options)
  assert.deepEqual(await backend[methods.fetch](a, page), await fetch(b, page))
  f.summary.workspace!.id = 'changed'
  assert.equal(await backend[methods.cancel](a), undefined)
  f.summary.workspace!.id = 'work'
  f.summary.instanceId = 'changed'
  assert.equal(await backend[methods.cancel](a), undefined)
  const refreshed = await f.connect(f.gateway.origin)
  assert.deepEqual(await refreshed.backend[methods.bootstrap](), f.summary)
  assert.deepEqual(f.calls, [[methods.create, other], [methods.create, claude], [methods.cancel, a],
    [methods.create, create], [methods.cancel, a], [methods.cancel, a]])
})

test('native watch items retain their original targets and order', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  for (const items of [[first(b)], [update(a)], [first(a), update(b)]]) {
    const source = observation(items)
    f.backend[methods.watch] = () => source.watch
    const stream = backend[methods.watch]([a])
    const reader = stream[Symbol.asyncIterator]()
    for (const value of items) assert.deepEqual(await reader.next(), { done: false, value })
    await stream.release()
    await source.released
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
  await assert.rejects(request, lost)
  assert.ok(one.ended.aborted)
  await assert.rejects(one.backend[methods.create](create), { code: 'oa:error.offline' })
  const next = await f.connect(f.gateway.origin)
  await next.backend[methods.bootstrap]()
  receipt.resolve(snapshot(a))
  assert.equal(await next.backend[methods.cancel](a), undefined)
  assert.deepEqual((await next.backend[methods.get]({ agentId: a }))?.agent, snapshot(a))
  assert.equal(count, 1)
})

test('native failures keep their diagnostics; disconnect never repeats work or waits for bootstrap', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  f.backend[methods.get] = async () => { throw new Error('private') }
  await assert.rejects(backend[methods.get]({ agentId: a }), { name: 'Error', message: 'private' })
  f.backend[methods.get] = async () => { throw new BackendError('oa:error.rejected') }
  await assert.rejects(backend[methods.get]({ agentId: a }), { code: 'oa:error.rejected', message: 'Request rejected' })
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<typeof f.summary>()
  f.backend[methods.bootstrap] = () => { started.resolve(); return ready.promise }
  const result = assert.rejects(backend[methods.bootstrap](), lost)
  await started.promise
  assert.deepEqual(await backend[methods.create](create), snapshot(a))
  await f.gateway.close()
  ready.resolve(f.summary)
  await result
  assert.deepEqual(f.calls, [[methods.create, create]])
})

test('a stalled bootstrap neither blocks a stream nor causes a late reopen after release', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  const started = Promise.withResolvers<void>()
  const ready = Promise.withResolvers<typeof f.summary>()
  const summary = f.backend[methods.bootstrap]
  f.backend[methods.bootstrap] = () => { started.resolve(); return ready.promise }
  const slow = backend[methods.bootstrap]()
  await started.promise
  const watch = backend[methods.watch]([a])
  assert.deepEqual(await watch[Symbol.asyncIterator]().next(), { done: false, value: first(a) })
  await watch.release()
  await f.watches[0]!.released
  f.backend[methods.bootstrap] = summary
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  ready.resolve(f.summary)
  assert.deepEqual(await slow, f.summary)
  assert.equal(f.watches.length, 1)
  assert.equal(f.watches[0]!.count(), 1)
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

test('no implicit provider check substitutes or rejects a selected identity', async (t) => {
  const f = await setup(t)
  const selected = { id: 'example-chat', family: 'claude', model: 'example[1m]', available: true } as const
  const { backend } = await f.connect()
  let providerReads = 0
  let provider: { id: string; family: string; model: string; available: boolean } = selected
  f.backend[methods.providers] = async () => {
    providerReads++
    throw Error('Unavailable: ' + provider.id)
  }
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  for (const name of ['claude', 'other']) {
    assert.deepEqual(await backend[methods.create]({ ...create, provider: name }), snapshot(a))
    assert.deepEqual(f.calls.at(-1), [methods.create, { ...create, provider: name }])
  }
  assert.equal(f.calls.length, 2)
  assert.deepEqual(await backend[methods.get]({ agentId: a }), { agent: snapshot(a), project: null })
  const input = { ...create, provider: selected.id }
  assert.deepEqual(await backend[methods.create](input), snapshot(a))
  const agent = { ...snapshot(a), provider: selected.id, model: selected.model }
  f.backend[methods.create] = async () => agent
  assert.deepEqual(await backend[methods.create](input), agent)
  provider = { ...selected, available: false }
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
  for (const patch of [{ id: 'replacement' }, { family: 'codex' }, { model: 'different' }]) {
    provider = { ...selected, ...patch }
    assert.deepEqual(await backend[methods.send](a, text, { messageId: 'never' }), { messageId: 'never', deliveryStatus: 'queued' })
  }
  assert.equal(providerReads, 0)
})

test('canvas calls are validated and never wait for bootstrap, history can span providers', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  assert.deepEqual(await backend[methods.history](), f.history)
  const view = { selected: 'home', canvases: {}, cards: {}, reading: {} }
  const stored: unknown[] = []
  f.backend[methods.lastView] = async (...args) => {
    stored.push(...args)
    return view
  }
  f.backend[methods.bootstrap] = async () => { throw new Error('offline') }
  assert.deepEqual(await backend[methods.lastView](view), view)
  await assert.rejects(backend[methods.lastView]({ ...view, records: [] } as typeof view), { code: 'oa:error.invalid' })
  assert.deepEqual(stored, [view])
  f.backend[methods.bootstrap] = async () => f.summary
  assert.equal(await backend[methods.cancel](a), undefined)
  const native = { ...f.history, entries: [{ agent: { ...snapshot(a), provider: 'claude' }, project: null }] }
  f.backend[methods.history] = async () => native
  assert.deepEqual(await backend[methods.history](), native)
})

test('the browser distinguishes an oversized layout edit from a malformed one before dispatch', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  const edit = t.mock.method(f.backend, methods.editLayout)
  const edits = [{ id: 't', set: { state: { set: { draft: '海'.repeat(2_500_000) } } } }]
  await assert.rejects(backend[methods.editLayout]({ pageId: 'p', sequence: 1, baseRevision: 0, edits }), { code: 'oa:error.overflow' })
  await assert.rejects(backend[methods.editLayout]({ pageId: 'p', sequence: 0, baseRevision: 0, edits: [] }), { code: 'oa:error.invalid' })
  assert.equal(edit.mock.callCount(), 0)
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
})
