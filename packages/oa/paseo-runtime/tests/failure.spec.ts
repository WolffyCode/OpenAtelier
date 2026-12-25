import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, vi } from 'vitest'
import { commandDirectory } from '../src/commands.ts'
import { PaseoRuntime } from '../src/runtime.ts'
import { endpoint, isLocal } from '../src/policy.ts'
import type { Owner } from '../src/storage.ts'
import { copySocket, fixture, readJson } from './fixture.ts'

type Journal = { identity: unknown; owner: Owner }

const signal = new AbortController().signal
const deadline = () => performance.now() + 5000

test('long multibyte socket names use an ephemeral loopback port', async (context) => {
  const { env } = fixture(context)
  const home = join(env.PASEO_HOME, '根'.repeat(34))
  const listen = await endpoint(home)
  assert.match(listen, /^127\.0\.0\.1:\d+$/)
  assert.ok(isLocal(home, listen))
  for (const invalid of ['127.0.0.1:6767', '127.0.0.1:7897', '127.0.0.1:65536', 'remote:1000']) {
    assert.ok(!isLocal(home, invalid))
  }
})

test('rejects a replaced server and a changed endpoint', async (context) => {
  const { state, config, runtime, close, targets, channel } = fixture(context)
  await runtime.acquire(signal)
  assert.deepEqual(targets, [channel])
  const reopened = () => new PaseoRuntime(config)
  state.serverId = 'changed'
  await assert.rejects(reopened().acquire(signal), /handshake/)
  assert.equal(close.mock.calls.length, 1)
  state.serverId = 'fixture'
  state.lock!.listen = '127.0.0.1:6767'
  await assert.rejects(reopened().acquire(signal), /endpoint/)
  assert.equal(targets.length, 2)
})

/** Its own daemon as an earlier Host may have left it, which no client can use any more. */
const unusable: [string, (home: ReturnType<typeof fixture>) => void][] = [
  ['has no private channel', ({ state }) => { delete state.lock!.ownerEndpoint }],
  ['lost the socket of its private channel', ({ retire, channel }) => { retire(channel) }],
  ['is starting its worker again', ({ state }) => { Object.assign(state.lock!, { listen: null, serverId: null, ownerEndpoint: undefined }) }],
  ['runs with other settings', ({ configFile }) => { writeFileSync(configFile, '{}') }],
  ['runs another plugin', ({ env }) => {
    writeFileSync(join(env.PASEO_HOME, 'oa-plugins/openatelier-suppliers/index.server.ts'), 'send(keys)')
  }],
  ['is of another release', ({ record }) => {
    const journal = readJson(record) as Journal
    writeFileSync(record, JSON.stringify({ ...journal, owner: { ...journal.owner, version: '0.22.1' } }))
  }],
]
for (const [what, change] of unusable) {
  test(`its own daemon that ${what} is stopped and another one started`, async (context) => {
    const home = fixture(context)
    const { runtime, config, starts, stops, state, channel, configFile } = home
    await runtime.acquire(signal)
    change(home)
    const reopened = new PaseoRuntime(config)
    const lease = await reopened.acquire(signal)
    assert.deepEqual([starts.length, stops.length, lease.generation], [2, 1, 1])
    assert.equal(state.lock?.ownerEndpoint, channel)
    assert.notEqual(readFileSync(configFile, 'utf8'), '{}')
    assert.deepEqual(await reopened.stop('quit', deadline(), signal), { kind: 'stopped' })
  })
}

test('a daemon that starts while another one still serves the home is not left behind, and a later try goes through', async (context) => {
  const { runtime, config, state, starts, stops } = fixture(context)
  const { startDaemonInstance } = config.control
  // As Paseo: it warns and goes on without the channel.
  config.control.startDaemonInstance = async (input) => {
    const { onReady = () => {}, ...rest } = input
    const started = await startDaemonInstance(rest)
    delete state.lock!.ownerEndpoint
    const { listen } = started.instance
    assert.ok(listen)
    onReady({ ...started.instance, listen })
    return started
  }
  const changes = runtime.observe(signal)[Symbol.asyncIterator]()
  await changes.next()
  const states: unknown[] = []
  const watching = (async () => { for (let left = 2; left > 0; left--) states.push((await changes.next()).value) })()
  await assert.rejects(runtime.acquire(signal), /still serves this home/)
  await watching
  assert.deepEqual(states, [{ state: 'starting' }, { state: 'offline', reason: 'leaving' }])
  assert.deepEqual([starts.length, stops.length, state.lock], [2, 2, null])
  config.control.startDaemonInstance = startDaemonInstance
  assert.equal((await runtime.acquire(signal)).generation, 1)
  await changes.return?.()
})

test('the private channel of another daemon of the same user is never opened', async (context) => {
  const { state, config, runtime, targets, channel } = fixture(context)
  await runtime.acquire(signal)
  // The owner's own Paseo keeps its socket in the same directory, named after its own home.
  const foreign = join(dirname(channel), 'owner-0123456789abcdef.sock')
  copySocket(channel, foreign)
  state.lock!.ownerEndpoint = foreign
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Unsafe daemon channel/)
  state.lock!.ownerEndpoint = channel
  chmodSync(channel, 0o666)
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Unsafe daemon channel/)
  chmodSync(channel, 0o600)
  chmodSync(dirname(channel), 0o755)
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /Unsafe daemon channel/)
  chmodSync(dirname(channel), 0o700)
  assert.equal(targets.length, 1)
  await new PaseoRuntime(config).acquire(signal)
  assert.ok(existsSync(foreign))
})

test('a competing launch cannot be adopted as this launch', async (context) => {
  const { state, runtime } = fixture(context)
  state.existing = true
  await assert.rejects(runtime.acquire(signal), /Another supervisor/)
})

test('unowned directory and journal changes prevent adoption', async (context) => {
  const { env, config, runtime, record, targets } = fixture(context)
  await runtime.acquire(signal)
  const wrong = new PaseoRuntime({ ...config, installationId: 'other' })
  await assert.rejects(wrong.acquire(signal), /installation/)
  const same = new PaseoRuntime(config)
  const journal = readJson(record) as Journal
  journal.owner.pid = -1
  writeFileSync(record, JSON.stringify(journal))
  await assert.rejects(same.acquire(signal), /record/)
  chmodSync(record, 0o644)
  await assert.rejects(same.acquire(signal), /metadata/)
  assert.equal(targets.length, 1)
  assert.throws(() => new PaseoRuntime({ ...config, installationId: ' ' }), /identity/)
  chmodSync(join(env.OA_DATA_ROOT, 'oa'), 0o755)
  assert.throws(() => new PaseoRuntime(config), /ownership directory/)
})

test('a daemon is replaced once its copy of the plugin is not the shipped one, and none starts where the copies are not in a directory', async (context) => {
  const { env, config, runtime: first, starts } = fixture(context)
  let runtime = first
  await runtime.acquire(signal)
  const copies = join(env.PASEO_HOME, 'oa-plugins/openatelier-suppliers')
  const shipped = readdirSync(copies)
  const changes = [
    () => { mkdirSync(join(copies, 'more')) },
    () => { renameSync(copies, join(env.PASEO_HOME, 'away')) },
  ]
  for (const [index, change] of changes.entries()) {
    change()
    runtime = new PaseoRuntime(config)
    await runtime.acquire(signal)
    assert.equal(starts.length, index + 2)
    assert.deepEqual(readdirSync(copies), shipped)
  }
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), { kind: 'stopped' })
  const elsewhere = join(env.PASEO_HOME, 'elsewhere')
  renameSync(join(env.PASEO_HOME, 'oa-plugins'), elsewhere)
  symlinkSync(elsewhere, join(env.PASEO_HOME, 'oa-plugins'))
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /plugin directory/)
  assert.equal(starts.length, 1 + changes.length)
})

test('foreign home contents are preserved before any lock acquisition', async (context) => {
  const { runtime, configFile, starts } = fixture(context)
  writeFileSync(configFile, 'foreign')
  await assert.rejects(runtime.acquire(signal), /Unclaimed/)
  assert.equal(starts.length, 0)
  assert.equal(readFileSync(configFile, 'utf8'), 'foreign')
})

test('an already vanished instance completes cleanup even on a cold stop', async (context) => {
  const { runtime, config, state, env, stops } = fixture(context)
  await runtime.acquire(signal)
  mkdirSync(join(env.PASEO_HOME, 'terminal-worker'), { mode: 0o700 })
  state.lock = null
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), { kind: 'stopped' })
  assert.equal(stops.length, 0)
  const reopened = new PaseoRuntime(config)
  assert.deepEqual(await reopened.stop('replace', deadline(), signal), { kind: 'stopped' })
})

test('startup freezes block an admitted waiter before publishing the lease', async (context) => {
  const { runtime } = fixture(context)
  const waiting = runtime.acquire(signal)
  const frozen = runtime.freeze(signal)
  await assert.rejects(waiting, /Generation/)
  await frozen
  runtime.thaw()
  const lease = await runtime.acquire(signal)
  await runtime.freeze(signal)
  runtime.recordProbe('new', lease.generation, 'start')
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), { kind: 'pending', reason: 'refresh' })
})

test('signal cancellation during ownership check cannot initiate a late stop', async (context) => {
  const { runtime, config, stops } = fixture(context)
  await runtime.acquire(signal)
  const abort = new AbortController()
  const read = config.control.readDaemonInstance
  config.control.readDaemonInstance = async (home) => {
    await Promise.resolve()
    abort.abort()
    return read(home)
  }
  const result = await runtime.stop('update', deadline(), abort.signal)
  assert.deepEqual(result, { kind: 'pending', reason: 'timeout' })
  assert.deepEqual(stops, [])
})

test('a late read cannot exceed the remaining deadline', async (context) => {
  const { runtime, config, state, stops } = fixture(context)
  await runtime.acquire(signal)
  const now = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
  context.onTestFinished(() => { clock.mockRestore() })
  config.control.readDaemonInstance = async () => {
    clock.mockReturnValue(now + 5000)
    return state.lock
  }
  const result = await runtime.stop('quit', now + 3000, signal)
  assert.deepEqual(result, { kind: 'pending', reason: 'unconfirmed' })
  assert.deepEqual(stops, [])
})

test('a forced or failed result is never sufficient for replacement', async (context) => {
  const { runtime, config } = fixture(context)
  await runtime.acquire(signal)
  config.control.stopDaemonInstance = async () => ({ action: 'stopped', pid: null, forced: true, usedLifecycleRpc: false })
  assert.deepEqual(await runtime.stop('update', deadline(), signal), { kind: 'pending', reason: 'unconfirmed' })
})

test('close and reconnect failures reach the Host reporter', async (context) => {
  const { runtime, listeners, close, report, state } = fixture(context)
  await runtime.acquire(signal)
  close.mockRejectedValue(new Error('close failed'))
  state.lock!.startedAt = 'other'
  listeners[0]!({ status: 'disconnected' })
  await vi.waitFor(() => {
    assert.equal(report.mock.calls.length, 2)
  })
})

test('a normal status change is ignored and a frozen disconnect does not reconnect', async (context) => {
  const { runtime, listeners, targets } = fixture(context)
  runtime.thaw()
  const lease = await runtime.acquire(signal)
  listeners[0]!({ status: 'connected' })
  assert.equal(lease.lost.aborted, false)
  await runtime.freeze(signal)
  listeners[0]!({ status: 'disconnected' })
  assert.ok(lease.lost.aborted)
  assert.equal(targets.length, 1)
})

test('stop during launch gives the launch up before there is a daemon', async (context) => {
  const { runtime, starts } = fixture(context)
  const waiting = runtime.acquire(signal)
  const refused = assert.rejects(waiting, /Host is stopping/)
  assert.deepEqual(await runtime.stop('replace', deadline(), signal), { kind: 'stopped' })
  await refused
  assert.equal(starts.length, 0)
})

test('failed journal write during scheduled cleanup reaches the Host reporter', async (context) => {
  vi.useFakeTimers()
  context.onTestFinished(() => { vi.useRealTimers() })
  const { runtime, config, report, stops } = fixture(context)
  await runtime.acquire(signal)
  runtime.recordProbe('probe', 1, 'start')
  await runtime.stop('quit', deadline(), signal)
  const reopened = new PaseoRuntime(config)
  const lease = await reopened.acquire(signal)
  lease.release()
  reopened.recordProbe('baseline', 1, 'finish')
  const storage = await import('../src/storage.ts')
  const spy = vi.spyOn(storage.ChannelFiles.prototype, 'save').mockImplementation(() => { throw new Error('synthetic failure') })
  context.onTestFinished(() => { spy.mockRestore() })
  await vi.advanceTimersByTimeAsync(65_000)
  assert.equal(report.mock.calls.length, 1)
  assert.equal(stops.length, 0)
})

test('refuse a reserved loopback target even when selected by the OS', async (context) => {
  const { runtime, starts } = fixture(context)
  const policy = await import('../src/policy.ts')
  const spy = vi.spyOn(policy, 'endpoint').mockResolvedValue('127.0.0.1:6767')
  context.onTestFinished(() => { spy.mockRestore() })
  await assert.rejects(runtime.acquire(signal), /port unavailable/)
  assert.equal(starts.length, 0)
})

test('a newer ownership file is preserved at shutdown', async (context) => {
  const { runtime, stops, record } = fixture(context)
  await runtime.acquire(signal)
  const next = readJson(record) as Journal
  next.owner.pid++
  writeFileSync(record, JSON.stringify(next))
  assert.deepEqual(await runtime.stop('replace', deadline(), signal), { kind: 'pending', reason: 'identity' })
  assert.deepEqual(readJson(record), next)
  assert.equal(stops.length, 0)
})

const malformedJournals: [string, (journal: Journal) => unknown, RegExp][] = [
  ['a non-object journal', () => [], /installation/],
  ['a missing owner', journal => ({ ...journal, owner: null }), /record/],
  ['an unknown stage', journal => ({ ...journal, owner: { ...journal.owner, stage: 'paused' } }), /record/],
  ['an online owner without a server', journal => ({ ...journal, owner: { ...journal.owner, serverId: null } }), /record/],
  ['an unknown shutdown reason', journal => ({ ...journal, owner: { ...journal.owner, reason: 'reboot' } }), /record/],
  ['an empty start time', journal => ({ ...journal, owner: { ...journal.owner, startedAt: '' } }), /record/],
  ['a numeric version', journal => ({ ...journal, owner: { ...journal.owner, version: 21 } }), /record/],
  ['a non-text endpoint', journal => ({ ...journal, owner: { ...journal.owner, listen: 6767 } }), /record/],
  ['a non-text channel', journal => ({ ...journal, owner: { ...journal.owner, ownerEndpoint: 7 } }), /record/],
  ['a channel of another home', journal => ({ ...journal, owner: { ...journal.owner, ownerEndpoint: '/tmp/paseo-501/owner-0123456789abcdef.sock' } }), /installation/],
  ['a remote endpoint', journal => ({ ...journal, owner: { ...journal.owner, listen: '10.0.0.1:80' } }), /installation/],
]
for (const [label, change, expected] of malformedJournals) {
  test(label + ' is never adopted', async (context) => {
    const { runtime, config, record, targets } = fixture(context)
    await runtime.acquire(signal)
    writeFileSync(record, JSON.stringify(change(readJson(record) as Journal)))
    await assert.rejects(new PaseoRuntime(config).acquire(signal), expected)
    assert.equal(targets.length, 1)
  })
}

test('a non-error abort reason still rejects only the cancelled waiter', async (context) => {
  const { runtime, state } = fixture(context)
  const { promise: connected, resolve } = Promise.withResolvers<undefined>()
  state.connected = connected.then(() => {})
  const controller = new AbortController()
  const cancelled = runtime.acquire(controller.signal)
  const kept = runtime.acquire(signal)
  controller.abort('closed')
  const error = await cancelled.catch((caught: unknown) => caught)
  assert.ok(error instanceof Error)
  assert.match(error.message, /aborted/)
  assert.equal(error.cause, 'closed')
  resolve(undefined)
  assert.equal((await kept).generation, 1)
})

test('a command can be placed before the first daemon runs, which then starts all the same', async (context) => {
  const { runtime, env, starts } = fixture(context)
  runtime.placeCommand('claude', undefined)
  assert.deepEqual(readdirSync(env.PASEO_HOME), [])
  runtime.placeCommand('claude', '/opt/claude')
  const lease = await runtime.acquire(new AbortController().signal)
  assert.equal(starts.length, 1)
  assert.deepEqual(readdirSync(commandDirectory(env.PASEO_HOME)), ['claude'])
  lease.release()
})

test('nothing is placed in a home that is not known to be ours, and the log tells once why no daemon starts there', async (context) => {
  const { runtime, env, report, starts } = fixture(context)
  writeFileSync(join(env.PASEO_HOME, 'someone'), '')
  runtime.placeCommand('claude', '/opt/claude')
  assert.deepEqual(readdirSync(env.PASEO_HOME), ['someone'])
  for (let time = 0; time < 2; time++) {
    await assert.rejects(runtime.acquire(new AbortController().signal), /Unclaimed/)
  }
  assert.equal(starts.length, 0)
  assert.deepEqual(report.mock.calls.map(([error]) => String(error)), ['Error: The private daemon did not start: Error: Unclaimed daemon directory'])
})

test('a daemon that does not start is told again once it had run in between', async (context) => {
  const { runtime, state, report } = fixture(context)
  const fails = async () => {
    state.fail = 2
    await assert.rejects(runtime.acquire(new AbortController().signal), /already in use/)
  }
  await fails()
  await fails()
  assert.equal(report.mock.calls.length, 1)
  assert.match(String(report.mock.calls[0]?.[0]), /did not start: .*already in use/u)
})
