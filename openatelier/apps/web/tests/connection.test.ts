/** A controlled bootstrap exercises the page's actual connection lifecycle without an account. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, methods, type Backend, type PublicError } from '@openatelier/contracts-backend'
import type { BackendConnection } from '@openatelier/frontend-backend-client'
import { createChatModel } from '@openatelier/plugin-chat/model'
import { PageConnection } from '../src/connection.ts'

function client() {
  const lifetime = new AbortController()
  let reads = 0
  function unexpected(): never {
    throw new Error('Only bootstrap is allowed')
  }
  const backend: Backend = {
    [methods.bootstrap]: async () => ({
      instanceId: 'instance', status: 'oa:ready', workspace: { id: 'work', cwd: '/work' },
      providers: [{ id: 'codex', model: null, available: ++reads > 1 }],
    }),
    [methods.get]: unexpected, [methods.watch]: unexpected, [methods.fetch]: unexpected,
    [methods.create]: unexpected, [methods.send]: unexpected, [methods.cancel]: unexpected,
    [methods.respond]: unexpected,
  }
  return { backend, ended: lifetime.signal, close: () => lifetime.abort(), reads: () => reads }
}

function card() {
  const model = createChatModel()
  const failures: PublicError[] = []
  return { ...model, failures, reportConnectionFailure(error: PublicError) { failures.push(error) } }
}

test('initial authentication failure is safe, stays offline and never replays the launch exchange', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = card()
  await page.open(Promise.reject(new BackendError('oa:error.unauthorized')))
  page.select(first)
  t.mock.timers.tick(60_000)
  assert.deepEqual(first.failures, [{ code: 'oa:error.unauthorized', message: 'Authentication required' }])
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
  const old = card()
  page.select(old)
  const late = Promise.withResolvers<BackendConnection>()
  const stale = page.open(late.promise)
  page.select()
  await old.dispose()
  const current = card()
  page.select(current)
  const live = client()
  await page.open(Promise.resolve(live))
  late.reject(new BackendError('oa:error.unauthorized'))
  await stale
  assert.deepEqual(old.failures, [])
  assert.equal(current.failures.length, 0)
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
  const first = card()
  page.select(first)
  const obsolete = client()
  const opening = page.open(Promise.resolve(obsolete))
  const failed = page.open(Promise.reject(new Error('private diagnostic')))
  page.close()
  await Promise.all([opening, failed])
  assert.ok(obsolete.ended.aborted)
  assert.deepEqual(first.failures, [])
})

test('a failed current attempt reaches only the active model and strips private diagnostics', async () => {
  const page = new PageConnection()
  const first = card()
  const second = card()
  page.select(first)
  page.select(second)
  await page.open(Promise.reject(new Error('private diagnostic')))
  assert.deepEqual(first.failures, [])
  assert.deepEqual(second.failures, [{ code: 'oa:error.internal', message: 'Internal service error' }])
  page.close()
})

test('cold availability refreshes only the unsent active card and never creates an agent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = card()
  const live = client()
  page.select(first)
  await page.open(Promise.resolve(live))
  assert.equal(first.getSnapshot().bootstrap?.providers[0]?.available, false)
  t.mock.timers.tick(500)
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(first.getSnapshot().bootstrap?.providers[0]?.available, true)
  assert.equal(first.getSnapshot().target, null)
  t.mock.timers.tick(60_000)
  assert.equal(live.reads(), 2)
  page.close()
})

test('a superseded refusal is ignored even before the next negotiation resolves', async () => {
  const page = new PageConnection()
  const current = card()
  page.select(current)
  const first = Promise.withResolvers<BackendConnection>()
  const next = Promise.withResolvers<BackendConnection>()
  const obsolete = page.open(first.promise)
  const active = page.open(next.promise)
  first.reject(new BackendError('oa:error.unauthorized'))
  await obsolete
  assert.equal(current.failures.length, 0)
  next.reject(new BackendError('oa:error.forbidden'))
  await active
  assert.deepEqual(current.failures.map(error => error.code), ['oa:error.forbidden'])
  page.close()
})

test('a new card observes a transport loss but never inherits the old draft or its provider timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new PageConnection()
  const first = card()
  const live = client()
  page.select(first)
  await page.open(Promise.resolve(live))
  first.setDraft('private draft')
  page.select()
  await first.dispose()
  t.mock.timers.tick(1000)
  assert.equal(live.reads(), 1)
  assert.ok(!live.ended.aborted)
  live.close()
  const second = card()
  page.select(second)
  assert.equal(second.getSnapshot().draft, '')
  assert.deepEqual(second.failures.map(error => error.code), ['oa:error.offline'])
  page.close()
})
