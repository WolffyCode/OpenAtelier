import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { afterEach, test, vi } from 'vitest'
import { PaseoRuntime } from '../src/runtime.ts'
import type { DaemonInstance } from '@getpaseo/server/daemon-control'
import type { Owner } from '../src/storage.ts'
import { copySocket, fixture, readJson } from './fixture.ts'

type Journal = { owner: Owner }

const signal = new AbortController().signal
const deadline = () => performance.now() + 5000
const stopped = { kind: 'stopped' }
const protectedStop = { kind: 'pending', reason: 'refresh' }
const conflict = { kind: 'pending', reason: 'identity' }
const unresolved = { kind: 'pending', reason: 'unconfirmed' }
afterEach(() => { vi.useRealTimers() })

for (const scenario of ['crash', 'prior boot', 'socket only', 'terminal only']) {
  test(scenario + ' is reclaimed on reopen and allows a subsequent stop', async (context) => {
    const { runtime, state, config, lockFile, socket, starts, stops, cleanups, retire, terminal } = fixture(context)
    await runtime.acquire(signal)
    state.lock = null
    assert.ok(existsSync(socket))
    assert.ok(existsSync(lockFile))
    if (scenario === 'prior boot') {
      const old = readJson(lockFile) as DaemonInstance
      writeFileSync(lockFile, JSON.stringify({ ...old, bootId: 'previous' }))
      retire(socket)
    }
    if (scenario === 'socket only' || scenario === 'terminal only') {
      retire(lockFile)
    }
    if (scenario === 'terminal only') {
      retire(socket)
      mkdirSync(dirname(terminal), { mode: 0o700 })
      writeFileSync(terminal, '{}')
    }
    const reopened = new PaseoRuntime(config)
    await reopened.acquire(signal)
    assert.equal(starts.length, 2)
    assert.equal(cleanups.length, 1)
    assert.equal(stops.length, 0)
    assert.equal(existsSync(terminal), false)
    assert.deepEqual(await reopened.stop('update', deadline(), signal), stopped)
    assert.equal(existsSync(lockFile), false)
    assert.equal(existsSync(socket), false)
  })
}

test('a pending cold journal is unknown until orphan cleanup is verified', async (context) => {
  const { runtime, state, config, record, cleanups, lockFile, socket } = fixture(context)
  await runtime.acquire(signal)
  runtime.recordProbe('active', 1, 'start')
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), protectedStop)
  const reopened = new PaseoRuntime(config)
  assert.equal(await reopened.inspect(signal), 'unknown')
  state.lock = null
  assert.deepEqual(await reopened.stop('replace', deadline(), signal), stopped)
  assert.equal(cleanups.length, 1)
  assert.equal(existsSync(lockFile), false)
  assert.equal(existsSync(socket), false)
  assert.equal((readJson(record) as Journal).owner.stage, 'stopped')
  assert.equal(await reopened.inspect(signal), 'idle')
})

test('a mismatched raw lock prevents cleanup, adoption and retries', async (context) => {
  const { runtime, state, config, lockFile, record, cleanups, starts, socket } = fixture(context)
  await runtime.acquire(signal)
  const original = readFileSync(record, 'utf8')
  const other = JSON.stringify({ ...state.lock, startedAt: 'newer' })
  state.lock = null
  writeFileSync(lockFile, other)
  const read = vi.spyOn(config.control, 'readDaemonInstance')
  const reopened = new PaseoRuntime(config)
  await assert.rejects(reopened.acquire(signal), /Abandoned lock/)
  assert.equal(read.mock.calls.length, 2)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), conflict)
  assert.equal(readFileSync(record, 'utf8'), original)
  assert.equal(readFileSync(lockFile, 'utf8'), other)
  assert.ok(existsSync(socket))
  assert.equal(cleanups.length, 0)
  assert.equal(starts.length, 1)
})

test('unsafe lock and socket paths are preserved', async (context) => {
  const { runtime, state, config, lockFile, socket, retire, record } = fixture(context)
  await runtime.acquire(signal)
  state.lock = null
  const reopened = new PaseoRuntime(config)
  retire(lockFile)
  symlinkSync(record, lockFile)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), conflict)
  retire(lockFile)
  retire(socket)
  symlinkSync(record, socket)
  assert.deepEqual(await reopened.stop('update', deadline(), signal), conflict)
  assert.ok(existsSync(record))
})

test('a crash leaves two sockets, and only this home\'s are cleaned', async (context) => {
  const { runtime, state, config, socket, channel, record } = fixture(context)
  await runtime.acquire(signal)
  assert.equal((readJson(record) as Journal).owner.ownerEndpoint, channel)
  const foreign = join(dirname(channel), 'owner-0123456789abcdef.sock')
  copySocket(channel, foreign)
  state.lock = null
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), stopped)
  assert.equal(existsSync(socket), false)
  assert.equal(existsSync(channel), false)
  assert.ok(existsSync(foreign))
})

test('a private channel left after a normal stop blocks swap until cold cleanup', async (context) => {
  const { runtime, config, channel, leftovers } = fixture(context)
  await runtime.acquire(signal)
  leftovers.channel = true
  assert.deepEqual(await runtime.stop('update', deadline(), signal), unresolved)
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), stopped)
  assert.equal(existsSync(channel), false)
})

test('a live socket without a live supervisor lock is never unlinked', async (context) => {
  const { runtime, state, config, socket, retire } = fixture(context)
  await runtime.acquire(signal)
  state.lock = null
  retire(socket)
  const server = createServer(connection => connection.end())
  server.listen(socket)
  await once(server, 'listening')
  context.onTestFinished(() => server[Symbol.asyncDispose]())
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), conflict)
  assert.ok(existsSync(socket))
})

test('socket left after a normal stop blocks swap until cold cleanup', async (context) => {
  const { runtime, config, socket, leftovers } = fixture(context)
  await runtime.acquire(signal)
  leftovers.socket = true
  assert.deepEqual(await runtime.stop('update', deadline(), signal), unresolved)
  assert.ok(existsSync(socket))
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), stopped)
  assert.equal(existsSync(socket), false)
})

test('a new lock between cleanup and socket removal prevents reuse', async (context) => {
  const { runtime, config, state, leftovers, socket } = fixture(context)
  await runtime.acquire(signal)
  state.lock = null
  leftovers.lock = true
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), conflict)
  assert.ok(existsSync(socket))
})

test('cleanup must confirm that the old supervisor is absent', async (context) => {
  const { runtime, state, config } = fixture(context)
  await runtime.acquire(signal)
  state.lock = null
  config.control.stopDaemonInstance = async () => ({ action: 'stopped', pid: 123, forced: false, usedLifecycleRpc: false })
  assert.deepEqual(await new PaseoRuntime(config).stop('update', deadline(), signal), unresolved)
})

test('late cold inspection cannot spend a second stop budget', async (context) => {
  const { runtime, config, state, cleanups } = fixture(context)
  await runtime.acquire(signal)
  state.lock = null
  const now = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now)
  context.onTestFinished(() => { clock.mockRestore() })
  config.control.readDaemonInstance = async () => {
    clock.mockReturnValue(now + 6000)
    return null
  }
  const reopened = new PaseoRuntime(config)
  reopened.claim()
  assert.deepEqual(await reopened.stop('update', now + 1000, signal), { kind: 'pending', reason: 'timeout' })
  assert.deepEqual(cleanups, [])
})

for (const isSocketGone of [false, true]) {
  test(`a process that got the PID of a crashed daemon is neither used nor stopped, its socket ${isSocketGone ? 'gone' : 'there'}`, async (context) => {
    const { runtime, config, state, starts, stops, cleanups, retire, channel, lock } = fixture(context)
    const giveAway = () => { state.processStartedAt = Date.parse(lock.startedAt) + 60_000 }
    await runtime.acquire(signal)
    giveAway()
    if (isSocketGone) retire(channel)
    await new PaseoRuntime(config).acquire(signal)
    assert.deepEqual([starts.length, stops.length, cleanups.length], [2, 0, 1])
    giveAway()
    assert.deepEqual(await new PaseoRuntime(config).stop('quit', deadline(), signal), stopped)
    assert.deepEqual([stops.length, cleanups.length], [0, 2])
  })
}

test('a Host that does not serve the data directory leaves the daemon of the one that does alone', async (context) => {
  const { runtime, config, record, stops, stopLater } = fixture(context)
  await runtime.acquire(signal)
  const journal = readFileSync(record, 'utf8')
  assert.deepEqual(await new PaseoRuntime(config).stop('dispose', deadline(), signal), unresolved)
  // Also while that one's daemon is starting.
  const starting = JSON.stringify({ ...JSON.parse(journal) as Journal, owner: { ...(JSON.parse(journal) as Journal).owner, stage: 'acquired' } })
  writeFileSync(record, starting)
  assert.deepEqual(await new PaseoRuntime(config).stop('dispose', deadline(), signal), unresolved)
  assert.deepEqual([readFileSync(record, 'utf8'), stops, stopLater.mock.calls], [starting, [], []])
})

test('a stop of a daemon an earlier Host left running has it stopped once its discovery is over', async (context) => {
  const { runtime, config, record, stops, stopLater, env } = fixture(context)
  await runtime.acquire(signal)
  // That Host died here. This one never opened a connection of its own.
  const next = new PaseoRuntime(config)
  next.claim()
  assert.deepEqual(await next.stop('dispose', deadline(), signal), protectedStop)
  assert.deepEqual([stops, stopLater.mock.calls], [[], [[env.PASEO_HOME, record, 65_000]]])
  assert.equal((readJson(record) as Journal).owner.stage, 'pending')
})

test('a stop of a daemon no client ever reached stops it at once', async (context) => {
  const { runtime, config, state, stops, stopLater } = fixture(context)
  state.connected = Promise.reject(new Error('refused'))
  runtime.claim()
  await assert.rejects(runtime.acquire(signal), /refused/)
  assert.deepEqual(await runtime.stop('dispose', deadline(), signal), stopped)
  assert.deepEqual([stops.length, stopLater.mock.calls.length, state.lock], [1, 0, null])
  // Neither does one another installation runs there instead count as left by this one.
  state.connected = Promise.resolve()
  await runtime.acquire(signal)
  state.lock!.startedAt = 'newer'
  const other = new PaseoRuntime(config)
  other.claim()
  assert.deepEqual(await other.stop('dispose', deadline(), signal), conflict)
  assert.equal(stops.length, 1)
})

for (const frozen of [true, false]) {
  test(`background discovery is protected with frozen=${String(frozen)}`, async (context) => {
    vi.useFakeTimers()
    const { runtime, stops } = fixture(context)
    const { generation } = await runtime.acquire(signal)
    if (frozen) {
      await runtime.freeze(signal)
      await assert.rejects(runtime.acquire(signal), /frozen/)
    }
    runtime.recordProbe('background', generation, 'start')
    runtime.thaw()
    runtime.recordProbe('background', generation, 'finish')
    vi.advanceTimersByTime(64_999)
    assert.deepEqual(await runtime.stop('update', deadline(), signal), protectedStop)
    assert.deepEqual(stops, [])
  })
}

for (const [finished, result] of [[false, protectedStop], [true, stopped]] as const) {
  test(`old probe callbacks cannot satisfy a new generation baseline, finished=${String(finished)}`, async (context) => {
    vi.useFakeTimers()
    const { runtime, listeners } = fixture(context)
    const first = await runtime.acquire(signal)
    listeners[0]!({ status: 'disconnected' })
    const next = await runtime.acquire(signal)
    runtime.recordProbe('late', first.generation, 'finish')
    if (finished) runtime.recordProbe('baseline', next.generation, 'finish')
    runtime.recordProbe('late', first.generation, 'start')
    vi.advanceTimersByTime(65_000)
    assert.equal(await runtime.inspect(signal), 'idle')
    assert.deepEqual(await runtime.stop('update', deadline(), signal), result)
  })
}

test('the last ordinary lease release never schedules a stop', async (context) => {
  vi.useFakeTimers()
  const { runtime, starts, stops } = fixture(context)
  const lease = await runtime.acquire(signal)
  lease.release()
  await vi.advanceTimersByTimeAsync(90_000)
  assert.deepEqual(stops, [])
  assert.equal(lease.lost.aborted, false)
  assert.equal((await runtime.acquire(signal)).client, lease.client)
  assert.equal(starts.length, 1)
})

for (const field of ['uid', 'desktopManaged']) {
  test('reject mismatched ' + field + ' before connecting', async (context) => {
    const { runtime, state, targets, config } = fixture(context)
    await runtime.acquire(signal)
    if (field === 'uid') {
      state.lock!.uid++
    } else {
      state.lock!.desktopManaged = true
    }
    await assert.rejects(new PaseoRuntime(config).acquire(signal), /ownership/)
    assert.equal(targets.length, 1)
  })
}

test('taking a daemon over withdraws the request to stop it, and it still goes once nobody needs it', async (context) => {
  vi.useFakeTimers()
  const { runtime, config, record, state, stops } = fixture(context)
  await runtime.acquire(signal)
  runtime.recordProbe('probe', 1, 'start')
  await runtime.stop('quit', deadline(), signal)
  const stage = () => (readJson(record) as Journal).owner
  assert.equal(stage().stage, 'pending')
  const reopened = new PaseoRuntime(config)
  const lease = await reopened.acquire(signal)
  // The process the earlier Host left to stop the daemon goes by this file, and leaves alone what it no longer names.
  assert.deepEqual([stage().stage, stage().reason], ['online', undefined])
  reopened.recordProbe('baseline', lease.generation, 'finish')
  lease.release()
  await vi.advanceTimersByTimeAsync(64_999)
  assert.equal(stage().stage, 'online')
  // An agent works on although its window was closed.
  state.working = [{}]
  await vi.advanceTimersByTimeAsync(65_000)
  assert.deepEqual([stage().stage, stops], ['online', []])
  state.working = []
  await vi.advanceTimersByTimeAsync(65_000)
  assert.equal((readJson(record) as Journal).owner.stage, 'stopped')
})
