/** Second-line checks around abandoned daemon state. Each case must leave the evidence untouched. */
import assert from 'node:assert/strict'
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import * as net from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import { afterEach, test, vi } from 'vitest'
import { PaseoRuntime } from '../src/index.ts'
import { fixture, readJson } from './fixture.ts'

vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>()
  return { ...actual, createConnection: vi.fn(actual.createConnection) }
})

const { createConnection: connect } = await vi.importActual<typeof import('node:net')>('node:net')
const signal = new AbortController().signal
const deadline = () => performance.now() + 5000
afterEach(() => { vi.mocked(net.createConnection).mockReset().mockImplementation(connect) })

/** @param change Runs after the socket was first inspected and before it is inspected again. */
function duringRefusalProbe(change: () => void) {
  vi.mocked(net.createConnection).mockImplementationOnce(((options: net.NetConnectOpts) => {
    change()
    return connect(options)
  }) as typeof net.createConnection)
}

async function deadSocket(path: string) {
  const server = net.createServer()
  server.listen(path)
  await once(server, 'listening')
  const parked = path + '.parked'
  renameSync(path, parked)
  await server[Symbol.asyncDispose]()
  renameSync(parked, path)
}

/** A crash leaves the supervisor's lock and socket behind while no process owns them. */
async function crashed(context: Parameters<typeof fixture>[0]) {
  const setup = fixture(context)
  await setup.runtime.acquire(signal)
  setup.state.lock = null
  return setup
}

for (const [label, change] of [
  ['desktopManaged', { desktopManaged: true }],
  ['another uid', { uid: process.getuid!() + 1 }],
] as const) {
  test(`an abandoned lock with ${label} is never cleaned or adopted`, async (context) => {
    const { config, lockFile, socket, cleanups, starts } = await crashed(context)
    const foreign = JSON.stringify({ ...readJson(lockFile) as object, ...change })
    writeFileSync(lockFile, foreign)
    await assert.rejects(new PaseoRuntime(config).acquire(signal), /Abandoned lock/)
    assert.equal(readFileSync(lockFile, 'utf8'), foreign)
    assert.ok(existsSync(socket))
    assert.deepEqual(cleanups, [])
    assert.equal(starts.length, 1)
  })
}

test('a hard-linked abandoned lock is never cleaned', async (context) => {
  const { config, lockFile, socket, cleanups, env } = await crashed(context)
  linkSync(lockFile, join(env.PASEO_HOME, 'alias'))
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Unsafe daemon lock/)
  assert.ok(existsSync(lockFile))
  assert.ok(existsSync(socket))
  assert.deepEqual(cleanups, [])
})

test('a socket replaced while its refusal is checked is preserved', async (context) => {
  const { config, socket, env, cleanups } = await crashed(context)
  const replacement = join(env.PASEO_HOME, 'replacement.sock')
  await deadSocket(replacement)
  duringRefusalProbe(() => { renameSync(replacement, socket) })
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Endpoint changed/)
  assert.ok(existsSync(socket))
  assert.equal(cleanups.length, 1)
})

test('a lock written while the socket refusal is checked stops cleanup', async (context) => {
  const { config, socket, lockFile, lock } = await crashed(context)
  duringRefusalProbe(() => { writeFileSync(lockFile, JSON.stringify(lock)) })
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Endpoint changed/)
  assert.ok(existsSync(socket))
  assert.ok(existsSync(lockFile))
})

test('a supervisor that reappears after cleanup is neither replaced nor adopted', async (context) => {
  const { config, socket, lock, starts } = await crashed(context)
  let reads = 0
  // Open and recovery see no owner. The check after the cleanup request sees a new one.
  config.control.readDaemonInstance = async () => (++reads > 2 ? lock : null)
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /not released/)
  assert.ok(existsSync(socket))
  assert.equal(starts.length, 1)
})

test('an empty lock from a supervisor that died while writing it is left to Paseo', async (context) => {
  const { config, lockFile, socket, starts, cleanups, stops } = await crashed(context)
  writeFileSync(lockFile, '')
  const reopened = new PaseoRuntime(config)
  await reopened.acquire(signal)
  assert.equal(starts.length, 2)
  assert.equal(cleanups.length, 1)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), { kind: 'stopped' })
  assert.equal(stops.length, 1)
  assert.equal(existsSync(lockFile), false)
  assert.equal(existsSync(socket), false)
})

test('an empty lock does not hold back an otherwise released channel', async (context) => {
  const { config, lockFile, socket, retire } = await crashed(context)
  retire(socket)
  writeFileSync(lockFile, '')
  const reopened = new PaseoRuntime(config)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), { kind: 'stopped' })
})

test('a lock Paseo cannot read is reported as a conflict without retries', async (context) => {
  const { config, starts } = await crashed(context)
  const unreadable = Object.assign(new Error('Cannot read daemon state'), { code: 'DAEMON_STATE_READ_FAILED' })
  const read = vi.fn(async () => { throw unreadable })
  config.control.readDaemonInstance = read
  const reopened = new PaseoRuntime(config)
  const error = await reopened.acquire(signal).catch((caught: unknown) => caught)
  assert.ok(error instanceof Error)
  assert.match(error.message, /Unreadable daemon lock/)
  assert.equal(error.cause, unreadable)
  assert.equal(read.mock.calls.length, 1)
  assert.equal(starts.length, 1)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), { kind: 'pending', reason: 'identity' })
})

test('a truncated abandoned lock is preserved as a conflict', async (context) => {
  const { config, lockFile, socket } = await crashed(context)
  writeFileSync(lockFile, '{"pid":')
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Unreadable daemon lock/)
  assert.equal(readFileSync(lockFile, 'utf8'), '{"pid":')
  assert.ok(existsSync(socket))
})

for (const content of ['[]', 'null']) {
  test(`an abandoned lock holding ${content} is preserved as a conflict`, async (context) => {
    const { config, lockFile } = await crashed(context)
    writeFileSync(lockFile, content)
    await assert.rejects(new PaseoRuntime(config).acquire(signal), /Abandoned lock/)
    assert.equal(readFileSync(lockFile, 'utf8'), content)
  })
}

test('terminal records keep the channel unreleased even with an empty lock', async (context) => {
  const { config, lockFile, socket, retire, terminal, leftovers } = await crashed(context)
  retire(socket)
  writeFileSync(lockFile, '')
  leftovers.terminal = true
  mkdirSync(join(terminal, '..'), { recursive: true, mode: 0o700 })
  writeFileSync(terminal, '{}')
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), { kind: 'pending', reason: 'unconfirmed' })
})
