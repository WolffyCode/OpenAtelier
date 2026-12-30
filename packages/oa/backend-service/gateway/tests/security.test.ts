/** HTTP authentication and WebSocket protocol rejection tests. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { apiWire } from '@openatelier/contracts-plugin'
import { methods, protocol } from '@openatelier/contracts-backend'
import { startGateway } from '../src/index.ts'
import { a, endpoint, fake, first, observation, setup, update, noFiles } from './fixture.ts'

function post(url: string, headers: Record<string, string>) {
  return new Promise<number | undefined>((resolve, reject) => {
    const req = request(url, { method: 'POST', headers }, (res) => {
      res.resume()
      resolve(res.statusCode)
    })
    req.on('error', reject)
    req.end()
  })
}

const hello = { type: 'oa:hello', protocol }
const bootstrap = { type: 'oa:call', requestId: 'r1', method: methods.bootstrap, args: [] }
const foreign = 'http://127.0.0.1:1'

test('Host and Origin precede a single atomic exchange, with no credential in the request URL', async (t) => {
  const { backend } = fake()
  const gateway = await startGateway({ backend: () => backend, files: noFiles, serve: (_, res) => res.writeHead(200).end() })
  t.after(() => gateway.close())
  const url = new URL(gateway.issueLaunchUrl())
  assert.equal(url.search, '')
  assert.equal(url.pathname, '/')
  assert.equal((await fetch(url)).status, 200)
  const origin = gateway.origin
  const authorization = 'Bearer ' + url.hash.slice('#oa:access='.length)
  const path = endpoint(gateway)
  assert.equal(await post(path, { authorization }), 403)
  assert.equal(await post(path, { origin: foreign, authorization }), 403)
  assert.equal(await post(path, { origin, authorization, host: 'localhost' }), 403)
  assert.equal(await post(path, { origin }), 401)
  assert.equal(await post(path + '?x', { origin, authorization }), 404)
  const responses = await Promise.all([1, 2].map(() => fetch(path, { method: 'POST', headers: { origin, authorization } })))
  assert.deepEqual(responses.map(res => res.status).sort(), [204, 401])
  const result = responses.find(response => response.status === 204)!
  const cookie = result.headers.get('set-cookie')!
  assert.ok(cookie.includes('HttpOnly') && cookie.includes('SameSite=Strict') && cookie.includes('Path=' + new URL(path).pathname))
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.equal(result.headers.get('access-control-allow-origin'), null)
  assert.equal(await post(path, { origin, authorization }), 401)
  await gateway.close()
  assert.throws(() => gateway.issueLaunchUrl(), { code: 'oa:error.offline' })
})

test('WebSocket requires the exact origin, authority, path and a session from this listener', async (t) => {
  const f = await setup(t)
  const issued = f.gateway.issueLaunchUrl()
  await f.connect(issued)
  await assert.rejects(f.connect(issued), { code: 'oa:error.unauthorized' })
  const origin = f.gateway.origin
  const cookie = f.cookie()
  const path = endpoint(f.gateway)
  const other = await startGateway({ backend: () => fake().backend, files: noFiles })
  t.after(() => other.close())
  for (const [url, headers] of [
    [path, { cookie }], [path, { origin }], [path, { origin: foreign, cookie }], [path, { origin: 'null', cookie }],
    [path, { origin, cookie, host: 'localhost' }], [path + '?legacy', { origin, cookie }],
    [path, { origin, cookie: cookie + '; ' + cookie }], [endpoint(other), { origin: other.origin, cookie }],
    [path, { origin, cookie, 'Sec-WebSocket-Protocol': 'legacy' }],
  ] as const) {
    const ws = new WebSocket(url, { headers })
    await assert.rejects(once(ws, 'open'), /403/)
  }
})

test('strict first frame, binary and extra fields close with 1002', async (t) => {
  const f = await setup(t)
  await f.connect()
  for (const [negotiated, frame] of [
    [false, bootstrap], [false, { ...hello, protocol: 'dsh:1' }], [false, { ...hello, extra: true }],
    [false, Buffer.from(JSON.stringify(hello))], [true, hello],
    [true, { ...bootstrap, extra: true }],
  ] as const) {
    const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
    await once(ws, 'open')
    if (negotiated) {
      ws.send(JSON.stringify(hello))
      assert.deepEqual(JSON.parse(String((await once(ws, 'message'))[0])), hello)
      ws.send(JSON.stringify(bootstrap))
      await once(ws, 'message')
    }
    ws.send(Buffer.isBuffer(frame) ? frame : JSON.stringify(frame))
    assert.equal((await once(ws, 'close'))[0], 1002)
  }
  assert.equal(f.calls.length, 0)
})

test('calling a watch rejects only the call and leaves the same socket usable', async (t) => {
  const f = await setup(t)
  await f.connect()
  const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
  t.after(() => ws.close())
  await once(ws, 'open')
  ws.send(JSON.stringify(hello))
  assert.deepEqual(await outcome(ws), hello)
  ws.send(JSON.stringify({ ...bootstrap, method: methods.watch }))
  assert.deepEqual(await outcome(ws), { type: 'oa:result', requestId: 'r1', ok: false,
    error: { name: 'Error', code: 'oa:error.unsupported', message: 'Unsupported operation' } })
  ws.send(JSON.stringify(bootstrap))
  assert.deepEqual(await outcome(ws), { type: 'oa:result', requestId: 'r1', ok: true, value: f.summary })
  assert.equal(f.calls.length, 0)
})

test('unknown methods reject only the operation and free its ID', async (t) => {
  const f = await setup(t)
  await f.connect()
  const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
  t.after(() => ws.close())
  await once(ws, 'open')
  const exchange = async (frame: object) => {
    ws.send(JSON.stringify(frame))
    return JSON.parse(String((await once(ws, 'message'))[0]))
  }
  assert.deepEqual(await exchange(hello), hello)
  for (const method of ['dsh:chat.send', 'chat.send', 'constructor']) {
    const error = { name: 'Error', code: 'oa:error.not-found', message: 'Resource not found' }
    assert.deepEqual(await exchange({ ...bootstrap, method }), { type: 'oa:result', requestId: 'r1', ok: false, error })
    assert.deepEqual(await exchange({ type: 'oa:stream.open', method, subscriptionId: 'r1', args: [] }),
      { type: 'oa:stream.end', subscriptionId: 'r1', error })
    assert.deepEqual(await exchange(bootstrap), { type: 'oa:result', requestId: 'r1', ok: true, value: f.summary })
  }
  assert.equal(f.calls.length, 0)
})

test('a native update over 4 MiB is intact, releases once and keeps requests usable', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  const item = update(a)
  assert.ok(item.kind === 'update' && item.value.type === 'agent_stream' && item.value.payload.event.type === 'turn_failed')
  item.value.payload.event.error = '汉'.repeat(1_400_000)
  const source = observation([first(a), item])
  f.backend[methods.watch] = () => source.watch
  const watch = backend[methods.watch]([a])
  const reader = watch[Symbol.asyncIterator]()
  assert.deepEqual(await reader.next(), { done: false, value: first(a) })
  assert.deepEqual(await reader.next(), { done: false, value: item })
  await watch.release()
  await source.released
  assert.equal(source.count(), 1)
  assert.deepEqual(await backend[methods.bootstrap](), f.summary)
})

test('a close on a different connection cannot release an active observation with that ID', async (t) => {
  const f = await setup(t)
  const { backend } = await f.connect()
  await backend[methods.bootstrap]()
  await backend[methods.get]({ agentId: a })
  const stream = backend[methods.watch]([a])
  const iterator = stream[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value.kind, 'snapshot')
  const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
  await once(ws, 'open')
  ws.send(JSON.stringify(hello))
  await once(ws, 'message')
  ws.send(JSON.stringify({ type: 'oa:stream.close', subscriptionId: '3' }))
  ws.send(JSON.stringify(bootstrap))
  await once(ws, 'message')
  assert.equal(f.watches[0]!.count(), 0)
  ws.close()
  await stream.release()
  await f.watches[0]!.released
  assert.equal(f.watches[0]!.count(), 1)
})

test('only outstanding calls and subscriptions reserve identifiers', async (t) => {
  const f = await setup(t)
  await f.connect()
  for (const mode of ['call', 'watch']) {
    const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
    await once(ws, 'open')
    const send = (frame: object) => ws.send(JSON.stringify(frame))
    const receive = async () => JSON.parse(String((await once(ws, 'message'))[0]))
    send(hello)
    assert.deepEqual(await receive(), hello)
    for (let n = 0; n < 2; n++) {
      send(bootstrap)
      assert.equal((await receive()).ok, true)
    }
    const hold = Promise.withResolvers<void>()
    const original = f.backend[methods.get]
    if (mode === 'watch') {
      send({ ...bootstrap, method: methods.get, args: [{ agentId: a }] })
      assert.equal((await receive()).ok, true)
      f.backend[methods.watch] = () => observation([first(a)]).watch
      send({ type: 'oa:stream.open', method: methods.watch, subscriptionId: bootstrap.requestId, args: [[a]] })
      assert.equal((await receive()).type, 'oa:stream.item')
    } else {
      f.backend[methods.get] = async (input) => { await hold.promise; return original(input) }
      send({ ...bootstrap, method: methods.get, args: [{ agentId: a }] })
    }
    try {
      send(bootstrap)
      assert.equal(await outcome(ws), 1002)
    } finally {
      f.backend[methods.get] = original
      hold.resolve()
      ws.close()
    }
  }
})

function outcome(ws: WebSocket) {
  return Promise.race([
    once(ws, 'close').then(([code]) => code),
    once(ws, 'message').then(([text]) => JSON.parse(String(text))),
  ])
}

test('plugin and ordinary requests share one active ID space and free completed IDs', async (t) => {
  const f = await setup(t)
  await f.connect()
  const ws = new WebSocket(endpoint(f.gateway), { origin: f.gateway.origin, headers: { cookie: f.cookie() } })
  t.after(() => ws.close())
  await once(ws, 'open')
  const send = (frame: object) => ws.send(JSON.stringify(frame))
  send(hello)
  assert.deepEqual(await outcome(ws), hello)
  const list = { type: apiWire.list, key: bootstrap.requestId }
  send(list)
  const reply = await outcome(ws)
  assert.equal(reply.type, apiWire.end)
  assert.equal(reply.error.code, 'oa:error.unsupported')
  send(bootstrap)
  assert.equal((await outcome(ws)).ok, true)
  const hold = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  const original = f.backend[methods.get]
  f.backend[methods.get] = async (input) => { entered.resolve(); await hold.promise; return original(input) }
  try {
    send({ ...bootstrap, method: methods.get, args: [{ agentId: a }] })
    await entered.promise
    send(list)
    assert.equal(await outcome(ws), 1002)
  } finally { hold.resolve() }
})
