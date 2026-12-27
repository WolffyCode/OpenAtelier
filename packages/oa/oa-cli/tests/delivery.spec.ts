import assert from 'node:assert/strict'
import { test } from 'vitest'
import { messages } from '../src/locales.ts'
import { deliveryError } from '../src/official.ts'
import { classify } from '@openatelier/backend-contract'
import { fixture } from './fixture.ts'

const lost = {
  code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown', name: 'DaemonConnectionError', message: 'Transport closed (code 1006)',
}
const json = JSON.stringify({ error: lost }, null, 2) + '\n'
const plain = 'Error: ' + lost.message + '\n'

test('send identifies the requested conversation after a dropped connection', () => {
  for (const args of [['--json', 'send', '--image', 'a', 'abc', 'paseo'], ['agent', 'send', 'abc', '--prompt', 'paseo']]) {
    const { target } = classify(args)
    assert.equal(target, 'abc')
    const message = messages.interrupted + '\n' + messages.inspect + '  oa logs abc'
    assert.equal(deliveryError(plain, target), message + '\n')
    assert.deepEqual(JSON.parse(deliveryError(json, target)), { error: { ...lost, message } })
  }
})

test('wait preserves its command error code and warns only when the transport closed', () => {
  const { target } = classify(['agent', '--json', 'wait', '--timeout', '30', 'abc'])
  assert.equal(target, 'abc')
  const error = { code: 'WAIT_FAILED', message: 'Failed to wait for agent: Transport closed (code 1006)' }
  const message = messages.interrupted + '\n' + messages.inspect + '  oa logs abc'
  assert.equal(deliveryError('Error: ' + error.message + '\n', target), message + '\n')
  assert.deepEqual(JSON.parse(deliveryError(JSON.stringify({ error }), target)), { error: { code: 'WAIT_FAILED', message } })
  const unrelated = JSON.stringify({ error: { code: 'WAIT_FAILED', message: 'Failed to wait for agent: invalid ID' } })
  assert.equal(deliveryError(unrelated, target), unrelated)
})

test('run leaves workspace notices intact and ends with one parseable error without guessing an ID', () => {
  const workspace = 'Created workspace example - paseo\n'
  const tip = 'Tip: pass --workspace <id> (or set PASEO_WORKSPACE_ID) to run in an existing workspace.\n'
  for (const args of [['run', '--worktree', 'demo', 'paseo', '--json'], ['agent', 'run', 'task']]) {
    const { target, command } = classify(args)
    assert.equal(command, 'run')
    assert.equal(target, undefined)
    const stderr = [workspace, tip, json].map(write => deliveryError(write, target)).join('')
    assert.ok(stderr.startsWith(workspace + tip))
    const message = messages.interrupted + '\n' + messages.missingId
    assert.deepEqual(JSON.parse(stderr.slice(workspace.length + tip.length)), { error: { ...lost, message } })
    assert.equal(deliveryError(plain, target), message + '\n')
    assert.match(message, /oa ls/u)
  }
})

test('an initial connection failure and unrelated errors retain the original text', () => {
  const first = 'Cannot connect to daemon at test: Transport closed (code 1006)'
  for (const text of ['Error: ' + first + '\n', JSON.stringify({ error: { ...lost, message: first } }),
    'Error: paseo failed\n', '{"error":{"code":"INVALID_FORMAT"}}\n']) {
    assert.equal(deliveryError(text, undefined), text)
  }
})

test('one request carries the caller and cwd, and printed replies are byte-for-byte unchanged', async (context) => {
  const f = fixture(context)
  const response = { kind: 'done', stdout: '我说的是 paseo，保留 Paseo 和 --help。\n', stderr: 'paseo\n', exitCode: 7 }
  const requests: unknown[] = []
  const path = await f.listen('backend', (socket) => {
    socket.once('data', (line: Buffer) => {
      requests.push(JSON.parse(line.toString()))
      socket.end(JSON.stringify(response) + '\n')
    })
  })
  f.publish(path)
  const argv = ['agent', 'send', 'abc', 'paseo']
  const result = await f.oa(argv, { PASEO_AGENT_ID: 'caller' })
  assert.deepEqual(requests, [{ argv, cwd: f.root, agentId: 'caller' }])
  assert.deepEqual(result, { code: 7, stdout: response.stdout, stderr: response.stderr })
})

test('a backend-only command cannot be handed to the official CLI', async (context) => {
  const f = fixture(context)
  f.publish(await f.listen('backend', (socket) => {
    socket.once('data', () => {
      socket.end(JSON.stringify({ kind: 'forward', home: f.root }) + '\n')
    })
  }))
  for (const argv of [['status'], ['agent', 'open', 'abc'], ['.']]) {
    const result = await f.oa(argv)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /没有返回有效/u)
  }
})

test('only the supplied private home receives the connection, even with inherited selectors', { timeout: 25_000 }, async (context) => {
  const f = fixture(context)
  let privateHits = 0
  let decoyHits = 0
  const fake = await f.daemon('.paseo', (socket) => {
    decoyHits++
    socket.destroy()
  })
  const home = await f.daemon('private', (socket) => {
    privateHits++
    socket.destroy()
  })
  f.publish(await f.listen('backend', (socket) => {
    socket.once('data', () => {
      socket.end(JSON.stringify({ kind: 'forward', home }) + '\n')
    })
  }))
  const result = await f.oa(['run', '--provider', 'fake/test', 'task', '--json'], { PASEO_HOME: fake, PASEO_HOST: 'unix://' + fake + '.sock' })
  assert.equal(result.code, 1)
  assert.ok(privateHits > 0)
  assert.equal(decoyHits, 0)
  assert.ok(!result.stderr.includes('不要直接重发'))
  assert.equal(result.stdout, '')
})

test('a lost reply never replays the request', async (context) => {
  const f = fixture(context)
  let requests = 0
  const address = await f.listen('backend', (socket) => {
    socket.once('data', () => {
      requests++
      socket.end()
    })
  })
  f.publish(address)
  const pending = f.oa(['send', 'abc', 'task'])
  const result = await pending
  assert.equal(requests, 1)
  assert.equal(result.code, 1)
  assert.match(result.stderr, /没有返回有效/u)
})

test('a connected restart can take longer than the discovery deadline', { timeout: 24_000 }, async (context) => {
  const f = fixture(context)
  f.publish(await f.listen('backend', (socket) => {
    socket.once('data', () => {
      setTimeout(() => {
        socket.end(JSON.stringify({ kind: 'done', exitCode: 0, stdout: 'restarted', stderr: '' }) + '\n')
      }, 17_000)
    })
  }))
  assert.deepEqual(await f.oa(['restart']), { code: 0, stdout: 'restarted', stderr: '' })
})
