/** Only directory leases end on a reparable drop. The kernel still owns its shared client. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createHostClient } from '@getpaseo/client/node'
import { test, vi, type TestContext } from 'vitest'
import { borrow } from '../src/kernel/borrowed.ts'
import { desktop } from './kernel/fixture.ts'

const online = { state: 'online', version: '0.22.4' } as const
const reconnecting = { ...online, state: 'reconnecting' } as const
const signal = new AbortController().signal

function fixture(context: TestContext) {
  const { root, installationId } = desktop(context)
  const client = createHostClient(join(root, 'unused.sock'), { clientId: 'fixture' })
  vi.spyOn(client, 'getLastServerInfoMessage').mockReturnValue({ serverId: 'server', hostname: 'fixture', status: 'server_info', version: online.version })
  const close = vi.spyOn(client, 'close')
  context.onTestFinished(() => client.close())
  const connect = vi.fn(async () => ({ client, ended: signal }))
  const borrowed = borrow({ connect, process: undefined, frozen: false }, installationId)
  return { ...borrowed, close, connect }
}

test('all old leases are lost before disconnect is announced; the same client gets a new generation', async (context) => {
  const { port, changed, close } = fixture(context)
  assert.deepEqual(Object.keys(port).sort(), ['acquire', 'health', 'installationId', 'observe', 'process'])
  const states = port.observe(signal)[Symbol.asyncIterator]()
  assert.deepEqual((await states.next()).value, { state: 'starting' })
  const first = port.acquire(signal)
  changed(online)
  const lease = await first
  assert.equal(lease.serverId, 'server')
  assert.equal(lease.generation, 1)
  assert.deepEqual((await states.next()).value, { state: 'online', generation: 1 })
  let stateAtLoss
  lease.lost.addEventListener('abort', () => { stateAtLoss = port.health })
  changed(reconnecting)
  assert.ok(lease.lost.aborted)
  assert.deepEqual(stateAtLoss, { state: 'online', generation: 1 })
  assert.deepEqual((await states.next()).value, { state: 'offline', reason: 'disconnect' })
  const waiting = port.acquire(signal)
  changed(online)
  const next = await waiting
  assert.equal(next.generation, 2)
  assert.equal(next.client, lease.client)
  assert.ok(!next.lost.aborted)
  assert.equal(close.mock.calls.length, 0)
  await states.return?.()
})

test('acquire waits for recovery; abandoning one wait never closes the client', async (context) => {
  const { port, changed, close, connect } = fixture(context)
  changed(online)
  changed(reconnecting)
  const user = new AbortController()
  const abandoned = port.acquire(user.signal)
  const other = port.acquire(signal)
  await Promise.resolve()
  assert.equal(connect.mock.calls.length, 0)
  user.abort()
  await assert.rejects(abandoned, { name: 'AbortError' })
  changed(online)
  assert.equal((await other).generation, 2)
  assert.equal(close.mock.calls.length, 0)
})

test('one borrower releasing twice has no effect on another borrower', async (context) => {
  const { port, changed, close } = fixture(context)
  changed(online)
  const a = await port.acquire(signal)
  const b = await port.acquire(signal)
  a.release()
  a.release()
  assert.equal(b.lost.aborted, false)
  assert.equal(a.client, b.client)
  assert.equal(b.generation, a.generation)
  assert.equal(close.mock.calls.length, 0)
})

for (const reason of ['identity', 'failed', 'stopped'] as const) {
  test(`offline (${reason}) rejects pending and new leases without starting a client`, async (context) => {
    const { port, changed, connect } = fixture(context)
    changed(online)
    changed(reconnecting)
    const waiting = port.acquire(signal)
    changed({ state: 'offline', reason, logTail: [] })
    assert.deepEqual(port.health, { state: 'offline', reason: reason === 'identity' ? 'identity' : 'connection' })
    await assert.rejects(waiting, { code: 'oa/kernel-offline' })
    await assert.rejects(port.acquire(signal), { code: 'oa/kernel-offline' })
    assert.equal(connect.mock.calls.length, 0)
  })
}

test('freezing makes borrowers wait without spinning; thawing reuses the same generation', async (context) => {
  const { port, changed, setFrozen, connect } = fixture(context)
  changed(online)
  setFrozen(true)
  const pending = port.acquire(signal)
  const user = new AbortController()
  const cancelled = port.acquire(user.signal)
  user.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.equal(await Promise.race([pending, nextTurn('waiting')]), 'waiting')
  assert.equal(connect.mock.calls.length, 0)
  setFrozen(false)
  assert.equal((await pending).generation, 1)
})

test('a stopped kernel reports offline and leaves the directory observer waiting for cancellation', async (context) => {
  const { port, changed } = fixture(context)
  const user = new AbortController()
  changed({ state: 'offline', reason: 'stopped', logTail: [] })
  const states = port.observe(user.signal)[Symbol.asyncIterator]()
  assert.deepEqual((await states.next()).value, { state: 'offline', reason: 'connection' })
  const pending = states.next()
  assert.equal(await Promise.race([pending, nextTurn('waiting')]), 'waiting')
  user.abort()
  assert.equal((await pending).done, true)
})
