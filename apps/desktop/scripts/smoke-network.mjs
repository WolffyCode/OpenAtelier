import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { channel } from 'node:diagnostics_channel'
import dns from 'node:dns'
import { appendFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import { join } from 'node:path'
import tls from 'node:tls'

const pid = process.pid
const report = join(process.env.HOME, `network-${pid}.jsonl`)
const probe = new AsyncLocalStorage()
const allowed = new Set()
const loopback = '127.0.0.1'
let attempts = 0

function record(event) {
  const message = { type: 'smoke-network', pid, ...event }
  appendFileSync(report, JSON.stringify(message) + '\n')
  if (process.connected) process.send(message)
}

function observe(layer, target) {
  const events = probe.getStore()
  if (events) events.push(`${layer} ${target}`)
  else record({ phase: 'attempt', layer, target, attempts: ++attempts })
}

function refuse(layer, target) {
  observe(layer, target)
  throw new Error(`offline smoke: ${layer} ${target}`)
}

function address(args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args
  if (typeof first === 'object') return first
  return { port: first, host: typeof second === 'string' ? second : 'localhost' }
}

function targetOf(options) {
  return `${options.hostname ?? options.host ?? 'localhost'}:${options.port ?? options.path}`
}

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = address(args)
  const target = targetOf(options)
  // A socket file reaches only another process of this machine.
  const isLocalFile = typeof options.path === 'string' && options.port === undefined
  if (!isLocalFile && !allowed.has(target)) refuse('socket', target)
  return connect.apply(this, args)
}
const secure = tls.connect
tls.connect = function (...args) {
  const target = targetOf(address(args))
  if (!allowed.has(target)) refuse('tls', target)
  return secure.apply(this, args)
}
for (const resolver of [dns, dns.promises]) {
  for (const method of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny']) {
    const original = resolver[method]
    resolver[method] = function (host, ...args) {
      if (method !== 'lookup' || host !== loopback) refuse('dns', host)
      return original.call(this, host, ...args)
    }
  }
}

function observeRequest(layer, target, path) {
  if (!allowed.has(target)) observe(layer, target + path)
}

for (const transport of [http, https]) {
  for (const method of ['request', 'get']) {
    const request = transport[method]
    transport[method] = function (input, ...args) {
      const options = typeof input === 'string' ? new URL(input) : input
      // A request that brings its own connection is judged by where that connection goes, not by the host it names.
      if (typeof options.createConnection !== 'function') {
        observeRequest(transport === http ? 'http' : 'https', targetOf(options), options.pathname ?? options.path ?? '/')
      }
      return request.call(this, input, ...args)
    }
  }
}
const fetch = globalThis.fetch
globalThis.fetch = function (input, ...args) {
  const url = new URL(input.url ?? input)
  observeRequest('fetch', url.host, url.pathname)
  return fetch(input, ...args)
}
channel('undici:request:create').subscribe(({ request }) => {
  observeRequest('undici', new URL(request.origin).host, request.path.split('?')[0])
})
syncBuiltinESMExports()

async function selfCheck(url) {
  const host = new URL(url)
  assert.equal(host.hostname, loopback)
  assert.ok(host.port && !['1', '7897'].includes(host.port))
  allowed.add(host.host)
  const service = http.createServer((_request, response) => response.end('fixture'))
  await new Promise((resolve, reject) => service.once('error', reject).listen(0, loopback, resolve))
  const port = service.address().port
  const target = `${loopback}:${port}`
  try {
    assert.ok(![1, 7897].includes(port))
    allowed.add(target)
    const request = number => new Promise((resolve, reject) => {
      http.get(`http://${loopback}:${number}/`, { agent: false }, response => {
        let text = ''
        response.on('data', data => { text += data })
        response.on('end', () => resolve(text))
      }).on('error', reject)
    })
    const events = []
    await probe.run(events, async () => {
      await assert.rejects(request(1), /offline smoke: socket/)
      await assert.rejects(request(7897), /offline smoke: socket/)
      assert.throws(() => dns.lookup('offline.invalid'), /offline smoke: dns/)
      assert.throws(() => tls.connect({ host: 'offline.invalid', port: 443 }), /offline smoke: tls/)
      assert.equal(await request(port), 'fixture')
    })
    assert.deepEqual(events, ['http 127.0.0.1:1/', 'socket 127.0.0.1:1', 'http 127.0.0.1:7897/', 'socket 127.0.0.1:7897',
      'dns offline.invalid', 'tls offline.invalid:443'])
    record({ phase: 'checked', events, attempts })
  } finally {
    allowed.delete(target)
    service.close()
  }
}

process.on('message', message => {
  if (message?.type === 'smoke-check') selfCheck(message.url).catch(error => record({ phase: 'error', error: String(error) }))
})
process.on('exit', () => record({ phase: 'exit', attempts }))
record({ phase: 'ready', telemetry: process.env.DSH_TELEMETRY_DISABLED, account: process.env.DSH_DESKTOP_ACCOUNT_SIGN_IN,
  home: process.env.DSH_HOME, documents: process.env.OA_DOCUMENTS_DIRECTORY, channel: process.env.OA_CHANNEL })
