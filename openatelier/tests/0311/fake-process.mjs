/** Ordinary Node launches. Only the first Host is started by the test runner. */
import assert from 'node:assert/strict'
import { exec, execFile, execFileSync, fork, spawn, spawnSync } from 'node:child_process'
import dgram from 'node:dgram'
import { Worker, SHARE_ENV } from 'node:worker_threads'
import dns from 'node:dns'
import { once } from 'node:events'
import http from 'node:http'

const { scenario, fixture, bait, outside, udp } = JSON.parse(process.env.OA_TEST_NETWORK)
const [, , role, epoch] = process.argv
const generation = Number(epoch)
const node = process.execPath
const loopback = '127.0.0.1'
const restarted = 2

async function wait(child) {
  const [code, signal] = await once(child, 'close')
  assert.equal(signal, null)
  assert.equal(code, 0)
}

function attemptHttp(port) {
  return new Promise(resolve => {
    const req = http.get({ host: loopback, port }, response => {
      response.resume()
      response.on('end', resolve)
    })
    req.on('error', resolve)
  })
}

async function exerciseCli() {
  switch (scenario) {
    case 'grandchild': {
      const source = 'try { require("node:http").get("http://127.0.0.1:' + outside + '/") } '
        + 'catch (error) { if (error.message !== "OA_NETWORK_BLOCKED") throw error }'
      const result = spawnSync(node, ['-e', source], { env: {}, stdio: 'inherit' })
      assert.equal(result.status, 0)
      break
    }
    case 'udp': {
      const socket = dgram.createSocket('udp4')
      try {
        await new Promise(resolve => socket.send('fixture', udp, loopback, resolve))
      } finally {
        socket.close()
      }
      break
    }
    case 'outbound':
      await attemptHttp(bait)
      break
    case 'resolver': {
      const resolver = new dns.promises.Resolver({ tries: 1, timeout: 250 })
      resolver.setServers([loopback + ':' + udp])
      await resolver.resolve4('fixture.invalid')
      break
    }
    case 'thread':
    case 'omit-thread':
    case 'eval':
    case 'shared': {
      const env = scenario === 'shared' ? SHARE_ENV : {}
      const evaluate = scenario === 'eval'
      const entry = evaluate ? 'process.exitCode = 0' : fixture
      const thread = new Worker(entry, { eval: evaluate, argv: ['thread', epoch], execArgv: [], env })
      const [status] = await once(thread, 'exit')
      assert.equal(status, 0)
      break
    }
    case 'shell':
      exec('exit 0')
      break
    case 'sync':
      execFileSync(node, ['-e', 'process.exitCode = 0'], { env: {} })
      break
  }
}

switch (role) {
  case 'host':
    await wait(spawn(node, [fixture, 'supervisor', epoch], { stdio: 'inherit' }))
    break
  case 'supervisor':
    for (const index of [generation, generation + 1]) {
      await wait(fork(fixture, ['worker', String(index)], { execArgv: [] }))
    }
    break
  case 'worker':
    await wait(execFile(node, [fixture, 'terminal', epoch]))
    await wait(spawn(node, [fixture, 'claude', epoch], { stdio: 'inherit' }))
    break
  case 'thread':
    if (scenario !== 'omit-thread') {
      await attemptHttp(outside).catch(error => assert.equal(error.message, 'OA_NETWORK_BLOCKED'))
    }
    break
  case 'terminal':
    break
  case 'claude':
    if (generation === restarted) {
      try {
        await exerciseCli()
      } catch (error) {
        assert.match(error.message, /^(OA_NETWORK_BLOCKED|Unmonitored process launch|Unmonitored worker)$/)
      }
    }
    break
  default:
    throw new Error('Unexpected fixture process')
}
