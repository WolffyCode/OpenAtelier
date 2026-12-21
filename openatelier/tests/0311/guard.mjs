/** Test-only Node preload. Each process reports its own probes and subsequent traffic. */
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { observeChildren } from './descendants.mjs'
import dns from 'node:dns'
import { appendFileSync } from 'node:fs'
import http from 'node:http'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import net from 'node:net'
import { threadId } from 'node:worker_threads'
import tls from 'node:tls'

const settings = JSON.parse(process.env.OA_TEST_NETWORK)
const { run, role, generation, journal, allowed, bait, launch, parent } = settings
const identity = { run, role, generation, launch, parent, thread: threadId, pid: process.pid }
const local = '127.0.0.1'
const proxy = 7897
const accepted = 204
const blocked = 'OA_NETWORK_BLOCKED'
const probes = []
let isProbing = true

function report(event, fields = {}) {
  appendFileSync(journal, JSON.stringify({ ...identity, event, ...fields }) + '\n', { mode: 0o600 })
}

function deny(layer, port) {
  if (isProbing) {
    probes.push(layer)
  } else {
    report('blocked', { layer, port })
  }
  throw new Error(blocked)
}

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const [target, host] = Array.isArray(args[0]) ? args[0] : args
  const options = typeof target === 'object' ? target : { port: target, host }
  if (options.host !== local || Number(options.port) !== allowed || options.path) {
    deny('socket', options.port)
  }
  return connect.apply(this, args)
}

const lookup = dns.lookup
dns.lookup = function (host, ...args) {
  if (host !== local) {
    deny('dns')
  }
  return lookup.call(this, host, ...args)
}
const lookupAsync = dns.promises.lookup
dns.promises.lookup = async function (host, ...args) {
  if (host !== local) {
    deny('dns')
  }
  return lookupAsync.call(this, host, ...args)
}
tls.connect = () => deny('tls')
for (const target of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
  for (const name of Object.getOwnPropertyNames(target)) {
    if (name.startsWith('resolve') || name === 'reverse' || name === 'lookupService') {
      target[name] = () => deny('dns')
    }
  }
}
for (const method of ['send', 'sendto', 'connect']) {
  dgram.Socket.prototype[method] = () => deny('udp')
}
observeChildren(settings, report)
syncBuiltinESMExports()

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('@anthropic-ai/claude-agent-sdk-')) {
      report('platform-lookup')
      throw new Error('Unexpected native Claude SDK lookup')
    }
    return nextResolve(specifier, context)
  },
})

function request(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: local, port, agent: false }, response => {
      response.resume()
      response.on('end', () => resolve(response.statusCode))
    })
    req.on('error', reject)
  })
}

const refusal = { message: blocked }
await assert.rejects(request(bait), refusal)
await assert.rejects(request(proxy), refusal)
const resolver = new dns.promises.Resolver({ tries: 1, timeout: 250 })
resolver.setServers([local + ':' + settings.udp])
await assert.rejects(async () => resolver.resolve4('fixture.invalid'), refusal)
assert.throws(() => tls.connect({ host: local, port: bait }), refusal)
const socket = dgram.createSocket('udp4')
try {
  assert.throws(() => socket.send('probe', settings.udp, local), refusal)
} finally {
  socket.close()
}
assert.equal(await request(allowed), accepted)
isProbing = false
report('ready', { probes })
process.once('exit', code => report('exit', { code }))
