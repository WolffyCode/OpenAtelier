/** Independent call and observation limits over a real loopback connection. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { methods, type Backend } from '@openatelier/contracts-backend'
import { a, first, page, setup, text } from './fixture.ts'

async function ready(t: TestContext) {
  const fixture = await setup(t)
  const { backend, ended } = await fixture.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  return { fixture, backend, ended }
}

async function open(backend: Backend) {
  const watch = backend[methods.watch]([a])
  assert.deepEqual((await watch[Symbol.asyncIterator]().next()).value, first(a))
  return watch
}

test('100 observations allow calls and a pending release never blocks new observations', async (t) => {
  const { fixture, backend, ended } = await ready(t)
  const drain = Promise.withResolvers<void>()
  const initial = await open(backend)
  for (let n = 2; n <= 32; n++) {
    await open(backend)
    if (n < 31) continue
    assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
    const messageId = 'at-' + n
    assert.deepEqual(await backend[methods.send](a, text, { messageId }), { messageId, deliveryStatus: 'queued' })
  }
  for (let n = 33; n <= 100; n++) await open(backend)
  assert.equal(fixture.watches.length, 100)
  assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
  assert.ok(fixture.watches.every(watch => watch.count() === 0))
  const source = fixture.watches[0]!
  const release = source.watch.release
  source.watch.release = async () => {
    await release()
    await drain.promise
  }
  try {
    await initial.release()
    await fixture.watches[0]!.released
    await open(backend)
    assert.equal((await backend[methods.fetch](a, page)).agentId, a)
  } finally {
    drain.resolve()
  }
  assert.deepEqual(fixture.calls.filter(([name]) => name !== methods.watch), [
    [methods.send, a, text, { messageId: 'at-31' }],
    [methods.send, a, text, { messageId: 'at-32' }],
  ])
  await open(backend)
  await backend[methods.cancel](a)
  assert.deepEqual(fixture.calls.at(-1), [methods.cancel, a])
  assert.equal(ended.aborted, false)
  assert.equal(fixture.sockets.length, 1)
  await fixture.gateway.close()
  assert.equal(fixture.watches.length, 102)
  assert.ok(fixture.watches.every(watch => watch.count() === 1))
})

test('more than 64 in-flight calls still allow requests, opening, closing and independent completion', async (t) => {
  const { fixture, backend, ended } = await ready(t)
  const drain = Promise.withResolvers<void>()
  const slot = Promise.withResolvers<void>()
  const get = fixture.backend[methods.get]
  let entered = 0
  fixture.backend[methods.get] = async (input) => {
    entered++
    await (entered === 1 ? slot.promise : drain.promise)
    return get(input)
  }
  const read = () => backend[methods.get]({ agentId: a }).then(value => value?.agent.id, (error: unknown) => error)
  const firstRead = read()
  const others = Array.from({ length: 62 }, read)
  try {
    const watch = await open(backend)
    assert.equal(entered, 63)
    others.push(read())
    const next = await open(backend)
    assert.equal(entered, 64)
    await watch.release()
    await fixture.watches[0]!.released
    others.push(read())
    assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
    assert.equal(entered, 65)
    assert.deepEqual(await backend[methods.send](a, text, { messageId: 'excess' }),
      { deliveryStatus: 'queued', messageId: 'excess' })
    assert.deepEqual(fixture.calls.filter(([name]) => name === methods.send), [[methods.send, a, text, { messageId: 'excess' }]])
    assert.equal(fixture.watches[1]!.count(), 0)
    slot.resolve()
    assert.equal(await firstRead, a)
    assert.deepEqual(await backend[methods.send](a, text, { messageId: 'accepted' }),
      { deliveryStatus: 'queued', messageId: 'accepted' })
    await next.release()
    await fixture.watches[1]!.released
    assert.equal(ended.aborted, false)
    assert.equal(fixture.sockets.length, 1)
  } finally {
    slot.resolve()
    drain.resolve()
  }
  assert.deepEqual(await Promise.all(others), Array(64).fill(a))
  assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
  assert.ok(fixture.watches.every(watch => watch.count() === 1))
})

const megabyte = 1024 * 1024

test('a frame of 101 MiB arrives, and a longer one ends only the connection that sent it', { timeout: 60_000 }, async (t) => {
  const { fixture, backend } = await ready(t)
  const other = await fixture.connect()
  const lengths: number[] = []
  fixture.backend[methods.send] = async (_agent, value) => {
    lengths.push(value.length)
    return { messageId: 'long', deliveryStatus: 'queued' }
  }
  const sent = t.mock.method(fixture.sockets[1]!, 'send')
  const frame = () => String(sent.mock.calls.at(-1)!.arguments[0]).length
  await other.backend[methods.send](a, '')
  const room = 101 * megabyte - frame()
  await other.backend[methods.send](a, 'x'.repeat(room))
  assert.equal(frame(), 101 * megabyte)
  await assert.rejects(other.backend[methods.send](a, 'x'.repeat(room + 1)), { outcome: 'unknown' })
  assert.equal(frame(), 101 * megabyte + 1)
  assert.equal(other.ended.aborted, true)
  assert.deepEqual(lengths, [0, room])
  assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
})

test('a window that stops reading is dropped before 64 MiB wait for it, and the others go on', { timeout: 60_000 }, async (t) => {
  const { fixture, backend } = await ready(t)
  const slow = await fixture.connect()
  const socket = fixture.sockets[1]!
  const large = 'x'.repeat(4 * megabyte)
  let answered = 0
  fixture.backend[methods.send] = async () => {
    answered++
    return { messageId: large, deliveryStatus: 'queued' }
  }
  socket.pause()
  const calls = Array.from({ length: 40 }, () => slow.backend[methods.send](a, '').then(() => 'answered', (error: { outcome?: string }) => error.outcome))
  await t.waitFor(() => assert.equal(answered, 40))
  assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
  socket.resume()
  const outcomes = await Promise.all(calls)
  assert.ok(slow.ended.aborted)
  // The kernel can deliver a few frames before the connection ends.
  const arrived = outcomes.filter(outcome => outcome === 'answered').length
  assert.ok(arrived < 20, String(arrived))
  assert.equal(outcomes.filter(outcome => outcome === 'unknown').length, 40 - arrived)
  assert.deepEqual(await backend[methods.bootstrap](), fixture.summary)
  const again = await fixture.connect()
  assert.deepEqual(await again.backend[methods.bootstrap](), fixture.summary)
})
