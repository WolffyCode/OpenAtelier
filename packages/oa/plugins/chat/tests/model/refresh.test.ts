import { canStop, type PermissionResult } from '../../src/client/model/index.ts'
/** Refreshing an observation keeps the current connection's outstanding writes. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { BackendError, methods } from '@openatelier/contracts-backend'
import type { AgentSnapshotPayload } from '@openatelier/contracts-backend'
import { createChatModel } from '../../src/client/model/index.ts'
import { agent, disconnected, fixture, flush, id, target } from './fixtures.ts'

const request = { id: 'first', provider: 'codex', name: 'CodexBash', kind: 'tool', input: { command: 'echo sample' } } as const
const decision = { behavior: 'allow' } as const
const result = { agentId: id, requestId: request.id, resolution: decision }

function active(turnId: string, requestId: string): AgentSnapshotPayload {
  return { ...agent, status: 'running', activeTurn: { turnId, startedAt: null }, pendingPermissions: [{ ...request, id: requestId }] }
}

const current = active('a', request.id)
const other = active('b', 'second')

async function scenario(action: 'approve' | 'cancel') {
  let calls = 0
  let snapshot = Promise.resolve(current)
  const receipt = Promise.withResolvers<PermissionResult>()
  const f = fixture({
    [methods.get]: async () => ({ agent: await snapshot, project: null }),
    [methods.respond]: async () => ++calls === 1 ? receipt.promise : result,
    [methods.cancel]: async () => { if (++calls === 1) await receipt.promise },
  })
  const model = createChatModel({ target })
  const state = model.getSnapshot
  const life = new AbortController()
  await model.connect(f.api, life.signal)
  f.feeds[0]!.snapshot(current)
  await flush()
  const act = () => action === 'approve' ? model.commands.requests.respond(request.id, decision) : model.commands.composer.stop()
  const failure = () => action === 'approve' ? state().requests.failures[request.id] : state().composer.stopError
  const locked = () => action === 'approve' ? Boolean(state().requests.submitting[request.id]) : state().composer.stopping
  const refresh = async (next: AgentSnapshotPayload | Promise<AgentSnapshotPayload> = current) => {
    const count = f.feeds.length
    snapshot = Promise.resolve(next)
    await model.commands.session.refresh()
    if (state().session.connection === 'oa:offline') return
    assert.equal(f.feeds.length, count + 1)
    assert.equal(f.feeds[count - 1]?.releases, 1)
    f.feeds[count]!.snapshot(await snapshot)
    await flush()
  }
  return { model, state, life, receipt, act, locked, failure, refresh, calls: () => calls }
}

for (const action of ['approve', 'cancel'] as const) {
  for (const code of ['oa:error.rejected', 'oa:error.overflow', 'DAEMON_REQUEST_TIMEOUT', 'DAEMON_CONNECTION_LOST'] as const) {
    test(action + ' settles ' + code + ' after refreshing the same target', async (t) => {
      const f = await scenario(action)
      t.after(f.model.dispose)
      const pending = f.act()
      await f.refresh()
      assert.equal(f.locked(), true)
      await f.act()
      assert.equal(f.calls(), 1)
      f.receipt.reject(Object.assign(new Error(code), { code }))
      await pending
      assert.equal(f.failure()?.code, code)
      assert.equal(f.locked(), false)
      await f.refresh()
      assert.equal(f.calls(), 1)
      await f.act()
      assert.equal(f.calls(), 2)
    })
  }

  test(action + ' explicitly rejected before refresh remains retryable', async (t) => {
    const f = await scenario(action)
    t.after(f.model.dispose)
    const pending = f.act()
    f.receipt.reject(new BackendError('oa:error.rejected'))
    await pending
    assert.equal(f.locked(), false)
    await f.refresh()
    assert.equal(f.locked(), false)
    await f.act()
    assert.equal(f.calls(), 2)
  })

  test(action + ' success after refresh resolves a permission but still awaits a terminal turn event for stop', async (t) => {
    const f = await scenario(action)
    t.after(f.model.dispose)
    const pending = f.act()
    await f.refresh()
    f.receipt.resolve(result)
    await pending
    if (action === 'approve') {
      assert.deepEqual(f.state().requests.pending, [])
      assert.equal(f.state().requests.result, result)
    } else {
      assert.equal(f.state().composer.stopping, true)
      assert.equal(canStop(f.state()), false)
    }
    await f.act()
    assert.equal(f.calls(), 1)
  })

  for (const next of [current, other]) {
    test(action + ' rejection during refresh belongs only to verified turn ' + next.activeTurn?.turnId, async (t) => {
      const f = await scenario(action)
      t.after(f.model.dispose)
      const pending = f.act()
      const get = Promise.withResolvers<AgentSnapshotPayload>()
      const refreshing = f.refresh(get.promise)
      await flush()
      f.receipt.reject(new BackendError('oa:error.overflow'))
      await flush()
      assert.equal(f.state().session.connection, 'oa:connecting')
      assert.equal(f.state().session.error, null)
      get.resolve(next)
      await Promise.all([refreshing, pending])
      assert.equal(f.locked(), false)
      assert.equal(f.failure()?.code, next === current ? 'oa:error.overflow' : undefined)
    })
  }

  for (const ended of [true, false]) {
    test(action + ' ignores a replaced connection with abort ' + ended, async (t) => {
      const f = await scenario(action)
      t.after(f.model.dispose)
      const pending = f.act()
      if (ended) f.life.abort(disconnected)
      const fresh = fixture({ [methods.get]: async () => ({ agent: current, project: null }) })
      await f.model.connect(fresh.api)
      fresh.feeds[0]!.snapshot(current)
      await flush()
      f.receipt.reject(new BackendError('oa:error.rejected'))
      await pending
      assert.equal(f.locked(), action === 'cancel')
      assert.equal(f.state().session.error, null)
      if (action === 'approve') assert.equal(f.failure()?.code, ended ? disconnected.code : 'oa:error.cancelled')
    })
  }

  test(action + ' keeps an explicit refusal until a failed read is retried on the same connection', async (t) => {
    const f = await scenario(action)
    t.after(f.model.dispose)
    const pending = f.act()
    const failed = Promise.withResolvers<AgentSnapshotPayload>()
    const reading = f.refresh(failed.promise)
    await flush()
    failed.reject(new BackendError('oa:error.unavailable'))
    await reading
    f.receipt.reject(new BackendError('oa:error.rejected'))
    await pending
    assert.equal(f.state().session.error?.code, 'oa:error.unavailable')
    await f.refresh()
    assert.equal(f.locked(), false)
    assert.equal(f.failure()?.code, 'oa:error.rejected')
    assert.equal(f.calls(), 1)
  })
}

test('a successful permission receipt cannot overwrite a replacement request after refresh', async (t) => {
  const f = await scenario('approve')
  t.after(f.model.dispose)
  const pending = f.act()
  await f.refresh(other)
  f.receipt.resolve(result)
  await pending
  assert.equal(f.state().requests.result, null)
  assert.equal(f.state().requests.pending[0]?.id, 'second')
  assert.equal(Boolean(f.state().requests.submitting.second), false)
})

test('a recheck that fails during a send reconnects by itself after the send, which goes out once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const receipt = Promise.withResolvers<void>()
  const sends: unknown[] = []
  let failing = false
  const f = fixture({
    [methods.get]: async () => {
      if (failing) throw new BackendError('oa:error.timeout')
      return { agent, project: null }
    },
    [methods.send]: async (...args) => {
      sends.push(args)
      await receipt.promise
      return { messageId: args[2]!.messageId, deliveryStatus: 'queued', guidance: '' }
    },
  })
  const model = createChatModel({ target, text: 'once' })
  t.after(model.dispose)
  await model.connect(f.api)
  f.feeds[0]!.snapshot()
  await flush()
  const sending = model.commands.composer.send()
  failing = true
  await model.recheckAgent()
  failing = false
  const state = () => model.getSnapshot()
  assert.deepEqual([state().session.connection, state().composer.sending], ['oa:offline', true])
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(30_000)
    await flush()
  }
  assert.equal(state().session.connection, 'oa:offline')
  receipt.resolve()
  await sending
  t.mock.timers.tick(30_000)
  await flush()
  assert.equal(state().session.connection, 'oa:ready')
  assert.equal(sends.length, 1)
  assert.equal(state().composer.text, '')
})

test('a recheck answered after the connection was replaced is not taken', async (t) => {
  const late = Promise.withResolvers<{ agent: AgentSnapshotPayload; project: null }>()
  let reads = 0
  const first = fixture({ [methods.get]: async () => reads++ ? late.promise : { agent, project: null } })
  const model = createChatModel({ target })
  t.after(model.dispose)
  await model.connect(first.api)
  const recheck = model.recheckAgent()
  const second = fixture()
  await model.connect(second.api)
  const kept = model.getSnapshot().session.agent
  const later = '2027-01-01T00:00:00Z'
  late.resolve({ agent: { ...agent, archivedAt: later, updatedAt: later }, project: null })
  await recheck
  assert.equal(model.getSnapshot().session.agent, kept)
})
