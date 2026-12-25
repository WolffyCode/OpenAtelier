/** Discovery against a structural daemon that answers in the released daemon's shapes and orders. */
import assert from 'node:assert/strict'
import { onTestFinished, test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentReport, ReportFrame } from '@openatelier/agent-contracts/host'
import type { CatalogQuery, HostId, SupplierId } from '@openatelier/agent-contracts/public'
import { PaseoAccount } from '../src/account.ts'
import { PaseoCatalog } from '../src/catalog.ts'
import { ProviderFailure } from '../src/failure.ts'
import { Guard } from '../src/leases.ts'
import { snapshotKey } from '../src/snapshot-watch.ts'
import { imageLimits } from '../src/message.ts'
import { fakePaseo, fakeRuntime, hostId, next, providerSnapshot, scripted } from './fake-paseo.ts'

/** What can be done with a Session that exists. */
const onceCreated = [
  'send', 'follow', 'cancel', 'respond', 'reconcile', 'earlier', 'search', 'configure', 'steer', 'queue', 'interrupt',
  'follow-task', 'stop-task', 'archive-task',
]

const cwd = '/work/project'
const query = { hostId, cwd }
const globalKey = snapshotKey(undefined)
const directoryKey = snapshotKey(cwd)
const signedOut = 'signed-out'

function entryOf(frame: ReportFrame): AgentReport {
  if (frame.kind === 'baseline') return frame.entries[0]!
  if (frame.kind === 'upsert') return frame.entry
  throw new Error('unexpected removal')
}

/** Frames coalesce to the latest state, so a test reads until the state it waits for.
 * @returns The first entry that satisfies the condition, within a few frames.
 */
async function until(stream: AsyncIterator<ReportFrame>, condition: (entry: AgentReport) => boolean) {
  for (let read = 0; read < 6; read++) {
    const entry = entryOf(await next(stream))
    if (condition(entry)) return entry
  }
  throw new Error('condition not reached')
}

/** Lets callbacks and promise chains that need no reader run. */
function settle() {
  return new Promise(resolve => setImmediate(resolve))
}

/** @returns A catalog on fresh doubles, before any stream is opened. */
function setup(prepare: (paseo: ReturnType<typeof fakePaseo>) => void = () => {}) {
  const paseo = fakePaseo()
  prepare(paseo)
  const doubles = fakeRuntime(paseo.client)
  const report = vi.fn()
  const account = new PaseoAccount(doubles.runtime, scripted, report)
  return { ...paseo, ...doubles, report, account, catalog: new PaseoCatalog(doubles.runtime, scripted, account, report) }
}

/** @returns The stream, its first frame and the doubles behind it. */
async function follow(prepare: (paseo: ReturnType<typeof fakePaseo>) => void = () => {}, target: CatalogQuery = query) {
  const doubles = setup(prepare)
  const controller = new AbortController()
  const stream = doubles.catalog.follow(target, controller.signal)
  const first = await next(stream)
  return { ...doubles, controller, stream, first }
}

/** @returns Each probe report as key kind and phase, for the probes of one connection. */
function phases(probes: [string, number, 'start' | 'finish'][]) {
  return probes.map(([key, , phase]) => {
    if (key === globalKey) return ['global', phase]
    if (key === directoryKey) return ['directory', phase]
    return [key.split(':')[0], phase]
  })
}

// Told also while the command is missing, so that it can be said what the agent takes.
const inputs = { prompt: { image: true, embeddedContext: true }, images: imageLimits, mcp: {}, plugins: [] }

test('a ready, signed-in agent offers selectable models and modes, of which planning is none', async () => {
  const { stream, first, calls } = await follow()
  assert.equal(first.kind, 'baseline')
  assert.deepEqual(entryOf(first), {
    hostId, id: scripted.id, availability: 'loading', login: 'checking',
    suppliers: [], modes: [], defaults: { isSupplierSet: false }, inputs, capabilities: [],
  })
  const installed = entryOf(await next(stream))
  assert.equal(installed.availability, 'ready')
  assert.equal(installed.login, 'checking')
  assert.deepEqual(installed.capabilities, [])
  const signedIn = entryOf(await next(stream))
  assert.deepEqual(signedIn, {
    hostId, id: scripted.id, availability: 'ready', version: '2.1.326', login: 'authenticated',
    suppliers: [{
      id: 'official', label: 'Scripted', official: true, status: 'ready', defaultModelId: 'opus',
      models: [{ id: 'opus', label: 'Opus', description: '', strengths: [] }, { id: 'sonnet', label: 'Sonnet', description: 'Fast', strengths: [] }],
    }],
    modes: [
      { id: 'default', label: 'Always Ask', description: 'Ask first', standing: { level: 'ask-always', practice: 'asks-before-changes' }, unattended: false },
    ],
    defaults: { supplierId: 'official', isSupplierSet: false, modeId: 'default' },
    inputs,
    capabilities: ['create', 'fork', 'carry-in', ...onceCreated],
  })
  assert.deepEqual(calls.getProvidersSnapshot.mock.calls, [[{}], [{ cwd }]])
  assert.deepEqual(calls.inspectProviderInstallation.mock.calls, [['scripted', { refresh: true }]])
})

test('an allowed default mode is offered as the default', async () => {
  const { stream } = await follow(({ state }) => { state.entries = [providerSnapshot({ defaultModeId: 'default' })] })
  await next(stream)
  assert.deepEqual(entryOf(await next(stream)).defaults, { supplierId: 'official', isSupplierSet: false, modeId: 'default' })
})

test('a missing command is not-installed and never asks for the account', async () => {
  const { stream, calls } = await follow(({ state }) => { state.installation = { inspection: { status: 'not_installed' } } })
  const missing = entryOf(await next(stream))
  assert.deepEqual([missing.availability, missing.login, missing.capabilities], ['not-installed', 'not-applicable', []])
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
})

test('a failed inspection is an error, distinct from a missing command', async () => {
  const { stream, calls, report } = await follow(({ state }) => { state.inspectionError = 'timed out' })
  assert.equal(entryOf(await next(stream)).availability, 'error')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
  assert.equal(report.mock.calls.length, 0)
})

test('an inspection that throws is an error and goes to the Host', async () => {
  const failure = new Error('request timed out')
  const { stream, report } = await follow(({ calls }) => { calls.inspectProviderInstallation.mockRejectedValueOnce(failure) })
  assert.equal(entryOf(await next(stream)).availability, 'error')
  assert.deepEqual(report.mock.calls, [[failure]])
})

for (const [label, patch] of [['disabled', { enabled: false }], ['absent', undefined]] as const) {
  test(`a ${label} source is never probed`, async () => {
    const { stream, calls, first, push } = await follow(({ state }) => {
      state.entries = patch ? [providerSnapshot(patch)] : []
    })
    assert.equal(entryOf(first).availability, 'disabled')
    push([providerSnapshot({ ...patch, status: 'loading' })], cwd)
    push([providerSnapshot({ ...patch, models: [] })], cwd)
    push([providerSnapshot()], cwd)
    assert.equal(entryOf(await next(stream)).availability, 'loading')
    assert.equal(calls.inspectProviderInstallation.mock.calls.length, 0)
    assert.equal(entryOf(await next(stream)).availability, 'ready')
    assert.equal(calls.inspectProviderInstallation.mock.calls.length, 1)
  })
}

for (const login of ['authenticated', 'signed-out', 'unknown'] as const) {
  test(`an account read as ${login} is shown so and withholds nothing`, async () => {
    const { stream } = await follow(({ state }) => { state.diagnostic = login })
    await next(stream)
    const entry = entryOf(await next(stream))
    assert.equal(entry.login, login)
    assert.deepEqual(entry.capabilities, ['create', 'fork', 'carry-in', ...onceCreated])
  })
}

test('a failed diagnostic is unknown, goes to the Host and still ends its probe', async () => {
  const failure = new Error('diagnostic timed out')
  const { stream, report, probes } = await follow(({ calls }) => { calls.getProviderDiagnostic.mockRejectedValueOnce(failure) })
  await next(stream)
  assert.equal(entryOf(await next(stream)).login, 'unknown')
  assert.deepEqual(report.mock.calls, [[failure]])
  assert.deepEqual(phases(probes).slice(-2), [['diagnostic', 'start'], ['diagnostic', 'finish']])
})

test('a wrapper without a reported version is still installed', async () => {
  const { stream } = await follow(({ state }) => { state.installation = { inspection: { status: 'installed' } } })
  await next(stream)
  assert.equal('version' in entryOf(await next(stream)), false)
})

test('probe keys name the scope by a hash, distinct per directory and global', () => {
  const other = snapshotKey('/work/other')
  for (const key of [globalKey, directoryKey, other]) {
    assert.match(key, /^snapshot:[0-9a-f]{16}$/)
  }
  assert.equal(new Set([globalKey, directoryKey, other]).size, 3)
})

test('loading is recorded when it arrives, before the reader takes a frame, for the directory and global scopes', async () => {
  const { stream, push, probes, leases } = await follow()
  const generation = leases[0]!.generation
  assert.deepEqual(probes, [[globalKey, generation, 'finish'], [directoryKey, generation, 'finish']])
  probes.length = 0
  push([providerSnapshot({ status: 'loading' })], cwd)
  push([providerSnapshot({ status: 'loading' })], cwd)
  push([providerSnapshot({ status: 'loading' })])
  push([providerSnapshot({ status: 'loading' })], '/work/other')
  assert.deepEqual(phases(probes), [['directory', 'start'], ['global', 'start']])
  push([providerSnapshot({ status: 'error' })], cwd)
  push([providerSnapshot()])
  assert.deepEqual(phases(probes).slice(2), [['directory', 'finish'], ['global', 'finish']])
  assert.ok(probes.every(([, recorded]) => recorded === generation))
  const failed = await until(stream, entry => entry.availability === 'error' && entry.login === 'authenticated')
  assert.deepEqual(failed.capabilities, [])
})

test('a global change alone records its probe without a new frame', async () => {
  const { stream, push, probes } = await follow()
  await next(stream)
  await next(stream)
  probes.length = 0
  push([providerSnapshot({ status: 'loading' })])
  push([providerSnapshot()])
  push([providerSnapshot({ status: 'error' })], cwd)
  // Ready to error is no probe: only entering and leaving loading are.
  assert.deepEqual(phases(probes), [['global', 'start'], ['global', 'finish']])
  assert.equal(entryOf(await next(stream)).availability, 'error')
})

test('an initial loading snapshot is a start, not a baseline', async () => {
  const { probes, stream } = await follow(({ state }) => { state.entries = [providerSnapshot({ status: 'unavailable' })] })
  assert.deepEqual(phases(probes), [['global', 'finish'], ['directory', 'finish']])
  const unavailable = entryOf(await next(stream))
  assert.equal(unavailable.availability, 'error')
  assert.deepEqual(unavailable.capabilities, [])
  const loading = await follow(({ state }) => { state.entries = [providerSnapshot({ status: 'loading' })] })
  assert.deepEqual(phases(loading.probes), [['global', 'start'], ['directory', 'start']])
})

test('an update older than the first read never replaces it, and a newer one does', async () => {
  const older = await follow(({ calls, push, now }) => {
    const stale = now()
    calls.getProvidersSnapshot.mockImplementation(async (options) => {
      // Pushed before the read was answered, and produced before it.
      if (options.cwd) push([providerSnapshot({ status: 'loading' })], cwd, stale)
      return { entries: [providerSnapshot()], generatedAt: now() }
    })
  })
  await next(older.stream)
  assert.equal(entryOf(await next(older.stream)).login, 'authenticated')
  assert.deepEqual(phases(older.probes).slice(0, 3), [['global', 'finish'], ['directory', 'start'], ['directory', 'finish']])
  const newer = await follow(({ calls, push, now }) => {
    calls.getProvidersSnapshot.mockImplementation(async (options) => {
      const read = now()
      if (options.cwd) push([providerSnapshot({ status: 'loading' })], cwd, now())
      return { entries: [providerSnapshot()], generatedAt: read }
    })
  })
  assert.equal(entryOf(newer.first).availability, 'loading')
  assert.deepEqual(phases(newer.probes), [['global', 'finish'], ['directory', 'start']])
})

test('the account read is protected as a probe until the daemon answers, whether or not the reader takes it', async () => {
  const { stream, calls, probes } = await follow()
  const { promise, resolve } = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(promise)
  await next(stream)
  const reading = next(stream)
  await settle()
  assert.deepEqual(phases(probes).slice(-1), [['diagnostic', 'start']])
  resolve({ diagnostic: signedOut })
  assert.equal(entryOf(await reading).login, 'signed-out')
  assert.deepEqual(phases(probes).slice(-2), [['diagnostic', 'start'], ['diagnostic', 'finish']])
  const [start, finish] = probes.slice(-2)
  assert.equal(start![0], finish![0])
})

test('a reader that leaves during a probe keeps watching until it ends, then lets go', async () => {
  const { stream, controller, push, probes, listeners, released, leases } = await follow()
  await next(stream)
  push([providerSnapshot({ status: 'loading' })])
  controller.abort()
  await settle()
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 1)
  assert.equal(released.mock.calls.length, 0)
  push([providerSnapshot()], cwd)
  push([providerSnapshot()])
  await settle()
  assert.deepEqual(phases(probes).slice(-1), [['global', 'finish']])
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal((await stream.next()).done, true)
})

test('a reader that leaves during a probe stops watching when the connection is replaced', async () => {
  const { stream, controller, push, probes, listeners, released, leases } = await follow()
  await next(stream)
  push([providerSnapshot({ status: 'loading' })], cwd)
  controller.abort()
  await settle()
  leases[0]!.lost.abort()
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal(phases(probes).filter(([, phase]) => phase === 'start').length, 1)
})

test('a connection lost during a probe lets go even though the probe never ended', async () => {
  const { stream, push, listeners, released, leases } = await follow()
  await next(stream)
  push([providerSnapshot({ status: 'loading' })], cwd)
  leases[0]!.lost.abort()
  await settle()
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal(leases[0]!.released, 1)
})

test('a reader parked on a frame that leaves releases everything without asking for another frame', async () => {
  const { stream, controller, listeners, released, leases } = await follow()
  await next(stream)
  controller.abort()
  await settle()
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal((await stream.next()).done, true)
  assert.equal(leases[0]!.released, 1)
})

test('a lost lease reports the agent unreachable, then a new lease resumes with upserts', async () => {
  const { stream, leases, listeners, released, acquire } = await follow()
  await next(stream)
  await next(stream)
  leases[0]!.lost.abort()
  const lost = await next(stream)
  assert.equal(lost.kind, 'upsert')
  assert.deepEqual(entryOf(lost), {
    hostId, id: scripted.id, availability: 'unreachable', login: 'unknown',
    suppliers: [], modes: [], defaults: { isSupplierSet: false }, inputs, capabilities: [],
  })
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  const resumed = await next(stream)
  assert.equal(resumed.kind, 'upsert')
  assert.equal(acquire.mock.calls.length, 2)
})

test('a lease lost after the installation frame asks the old connection nothing more', async () => {
  const { stream, leases, calls } = await follow()
  await next(stream)
  leases[0]!.lost.abort()
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
})

test('an account read that succeeds after its connection was lost is never published', async () => {
  const { stream, leases, calls } = await follow()
  const { promise, resolve } = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(promise)
  await next(stream)
  const pending = next(stream)
  await settle()
  leases[0]!.lost.abort()
  resolve({ diagnostic: 'authenticated' })
  assert.equal(entryOf(await pending).availability, 'unreachable')
})

test('a request that fails because its connection was lost is not reported', async () => {
  const { stream, leases, calls, report } = await follow()
  const { promise, reject } = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(promise)
  await next(stream)
  const pending = next(stream)
  await settle()
  leases[0]!.lost.abort()
  reject(new Error('connection closed'))
  assert.equal(entryOf(await pending).availability, 'unreachable')
  assert.equal(report.mock.calls.length, 0)
})

test('an unavailable runtime waits for another lease to bring it online', async () => {
  const { catalog, failures, health, acquire } = setup()
  failures.push(new Error('connection refused'))
  health.push({ state: 'offline', reason: 'connection' })
  const stream = catalog.follow(query, new AbortController().signal)
  const { availability, unreachable } = entryOf(await next(stream))
  assert.deepEqual([availability, unreachable], ['unreachable', 'failed'])
  // Others try again: the same failure says nothing new, another one does.
  const waiting = next(stream)
  health.push({ state: 'starting' })
  health.push({ state: 'offline', reason: 'connection' })
  health.push({ state: 'offline', reason: 'leaving' })
  assert.equal(entryOf(await waiting).unreachable, 'leaving')
  assert.equal(acquire.mock.calls.length, 1)
  const regained = next(stream)
  health.push({ state: 'online', generation: 1 })
  const frame = await regained
  assert.equal(frame.kind, 'upsert')
  assert.equal(entryOf(frame).unreachable, undefined)
  assert.equal(acquire.mock.calls.length, 2)
})

test('cancelling while waiting for the runtime ends the stream quietly', async () => {
  const { catalog, failures } = setup()
  failures.push(new Error('connection refused'))
  const controller = new AbortController()
  const stream = catalog.follow(query, controller.signal)
  await next(stream)
  const waiting = stream.next()
  controller.abort()
  assert.equal((await waiting).done, true)
})

test('a broken health stream is reported as offline', async () => {
  const { catalog, failures, runtime } = setup()
  failures.push(new Error('connection refused'))
  runtime.observe = () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('closed')) }) })
  const stream = catalog.follow(query, new AbortController().signal)
  await next(stream)
  await assert.rejects(stream.next(), (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
})

test('a health stream that ends without coming online retries the lease', async () => {
  const { catalog, failures, runtime } = setup()
  failures.push(new Error('connection refused'))
  runtime.observe = () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) })
  const stream = catalog.follow(query, new AbortController().signal)
  await next(stream)
  assert.equal((await next(stream)).kind, 'upsert')
})

test('a health stream that rejects on cancellation ends the stream quietly', async () => {
  const { catalog, failures, runtime } = setup()
  failures.push(new Error('connection refused'))
  const controller = new AbortController()
  runtime.observe = () => ({
    [Symbol.asyncIterator]: () => ({
      next: () => {
        controller.abort()
        return Promise.reject(new Error('aborted'))
      },
    }),
  })
  const stream = catalog.follow(query, controller.signal)
  await next(stream)
  assert.equal((await stream.next()).done, true)
})

test('cancelling before any lease, or during the acquisition, ends the stream without a frame', async () => {
  const before = new AbortController()
  before.abort()
  assert.equal((await setup().catalog.follow(query, before.signal).next()).done, true)
  const { catalog, runtime } = setup()
  const during = new AbortController()
  runtime.acquire = async () => {
    during.abort()
    throw new Error('aborted')
  }
  assert.equal((await catalog.follow(query, during.signal).next()).done, true)
})

test('cancelling while the first snapshot is read ends quietly and lets go', async () => {
  const { catalog, calls, listeners, released, leases } = setup()
  const controller = new AbortController()
  calls.getProvidersSnapshot.mockImplementationOnce(async () => {
    controller.abort()
    return { entries: [providerSnapshot()], generatedAt: new Date().toISOString() }
  })
  assert.equal((await catalog.follow(query, controller.signal).next()).done, true)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal(leases[0]!.released, 1)
})

test('a snapshot failure on a live connection ends the stream with that error and lets go', async () => {
  const failure = new Error('snapshot failed')
  const { catalog, state, listeners, released, leases } = setup()
  state.snapshotFailure = failure
  await assert.rejects(catalog.follow(query, new AbortController().signal).next(), failure)
  // The failure goes out where it is checked; the stream lets go right after.
  await settle()
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
})

test('an event subscription that fails to start removes the listener and releases the lease once', async () => {
  const failure = new Error('subscription failed')
  const { catalog, calls, listeners, leases } = setup()
  calls.observeEvents.mockImplementationOnce(() => { throw failure })
  await assert.rejects(catalog.follow(query, new AbortController().signal).next(), failure)
  // The failure goes out where it is checked; the stream lets go right after.
  await settle()
  assert.equal(listeners.size, 0)
  assert.equal(leases[0]!.released, 1)
})

test('an interest that cannot be released goes to the Host', async () => {
  const failure = new Error('release failed')
  const { stream, controller, released, report } = await follow(({ released }) => { released.mockRejectedValueOnce(failure) })
  controller.abort()
  await settle()
  assert.equal(released.mock.calls.length, 1)
  assert.deepEqual(report.mock.calls, [[failure]])
  assert.equal((await stream.next()).done, true)
})

test('the global catalog asks for no directory and follows only global updates', async () => {
  const { stream, push, calls, probes } = await follow(() => {}, { hostId })
  await next(stream)
  await next(stream)
  push([providerSnapshot({ status: 'loading' })], cwd)
  push([providerSnapshot({ status: 'loading' })])
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  assert.deepEqual(calls.getProvidersSnapshot.mock.calls, [[{}]])
  assert.deepEqual(phases(probes).filter(([kind]) => kind === 'directory'), [])
})

test('a wake without a visible change publishes no frame', async () => {
  const { stream, push, listeners } = await follow()
  await until(stream, entry => entry.login === 'authenticated')
  const waiting = next(stream)
  await settle()
  push([providerSnapshot()], cwd)
  for (const listener of listeners) listener({ type: 'agent_update', agentId: 'a', payload: { kind: 'remove', agentId: 'a' } })
  await settle()
  push([providerSnapshot({ status: 'error' })], cwd)
  assert.equal(entryOf(await waiting).availability, 'error')
})

test('a snapshot without models, modes or a default offers none', async () => {
  const { stream } = await follow(({ state }) => {
    state.entries = [providerSnapshot({ models: undefined, modes: undefined, defaultModeId: null })]
  })
  const entry = await until(stream, candidate => candidate.login === 'authenticated')
  assert.deepEqual([entry.suppliers, entry.modes, entry.defaults, entry.capabilities], [[], [], { isSupplierSet: false }, onceCreated])
})

test('a listener that cannot be added releases the lease and leaves nothing behind', async () => {
  const failure = new Error('client closed')
  const { catalog, calls, leases } = setup()
  calls.subscribe.mockImplementationOnce(() => { throw failure })
  await assert.rejects(catalog.follow(query, new AbortController().signal).next(), failure)
  // The failure goes out where it is checked; the stream lets go right after.
  await settle()
  assert.equal(calls.observeEvents.mock.calls.length, 0)
  assert.equal(leases[0]!.released, 1)
})

test('an explicit refresh is protected from its start until the daemon answers, under a key no catalog reuses', async () => {
  const { catalog, calls, probes, leases, runtime, report, account } = setup()
  calls.refreshProvidersSnapshot.mockImplementationOnce(async () => {
    assert.deepEqual(phases(probes), [['refresh', 'start']])
    return { acknowledged: true }
  })
  await catalog.refresh(query, new AbortController().signal)
  await new PaseoCatalog(runtime, scripted, account, report).refresh({ hostId }, new AbortController().signal)
  assert.deepEqual(calls.refreshProvidersSnapshot.mock.calls, [[{ providers: ['scripted'], cwd }], [{ providers: ['scripted'] }]])
  assert.deepEqual(phases(probes), [['refresh', 'start'], ['refresh', 'finish'], ['refresh', 'start'], ['refresh', 'finish']])
  assert.equal(probes[0]![0], probes[1]![0])
  assert.notEqual(probes[0]![0], probes[2]![0])
  assert.deepEqual(leases.map(lease => lease.released), [1, 1])
})

test('an unacknowledged or failed refresh still closes its probe and lease', async () => {
  const { catalog, state, calls, probes, leases } = setup()
  state.acknowledged = false
  await assert.rejects(catalog.refresh(query, new AbortController().signal),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'unknown-result')
  calls.refreshProvidersSnapshot.mockRejectedValueOnce(new Error('disconnected'))
  await assert.rejects(catalog.refresh(query, new AbortController().signal), /disconnected/)
  assert.deepEqual(probes.map(([, , phase]) => phase), ['start', 'finish', 'start', 'finish'])
  assert.deepEqual(leases.map(lease => lease.released), [1, 1])
})

test('refreshing a disabled source probes nothing, and a cancelled refresh never starts', async () => {
  const { catalog, state, calls, probes, leases } = setup(({ state }) => { state.entries = [providerSnapshot({ enabled: false })] })
  await catalog.refresh(query, new AbortController().signal)
  state.entries = []
  await catalog.refresh(query, new AbortController().signal)
  state.entries = [providerSnapshot()]
  const controller = new AbortController()
  calls.getProvidersSnapshot.mockImplementationOnce(async () => {
    controller.abort()
    return { entries: [providerSnapshot()], generatedAt: new Date().toISOString() }
  })
  await assert.rejects(catalog.refresh(query, controller.signal), /aborted/)
  assert.equal(calls.refreshProvidersSnapshot.mock.calls.length, 0)
  assert.deepEqual(probes, [])
  assert.deepEqual(leases.map(lease => lease.released), [1, 1, 1])
})

test('an explicit refresh checks the command and account again for live views of that Host and directory only', async () => {
  const { stream, catalog, state, calls, push } = await follow()
  await next(stream)
  assert.equal(entryOf(await next(stream)).login, 'authenticated')
  state.diagnostic = signedOut
  await catalog.refresh({ hostId, cwd: '/work/other' }, new AbortController().signal)
  await catalog.refresh({ hostId: brandString<HostId>('host-2'), cwd }, new AbortController().signal)
  push([providerSnapshot({ status: 'error' })], cwd)
  assert.equal(entryOf(await next(stream)).login, 'authenticated')
  assert.equal(calls.inspectProviderInstallation.mock.calls.length, 1)
  push([providerSnapshot()], cwd)
  await next(stream)
  await catalog.refresh(query, new AbortController().signal)
  const frames: AgentReport[] = []
  for (let index = 0; index < 3; index++) frames.push(entryOf(await next(stream)))
  assert.deepEqual(frames.map(entry => [entry.availability, entry.login]), [['loading', 'checking'], ['ready', 'checking'], ['ready', 'signed-out']])
  assert.deepEqual(frames.map(entry => entry.capabilities.includes('create')), [false, false, true])
  assert.equal(calls.inspectProviderInstallation.mock.calls.length, 2)
})

test('a refresh for another Host, or begun on an earlier connection, leaves the view as it is', async () => {
  const { stream, catalog, calls, leases, push } = await follow()
  await until(stream, entry => entry.login === 'authenticated')
  await catalog.refresh({ hostId: brandString<HostId>('host-2'), cwd }, new AbortController().signal)
  const answered = Promise.withResolvers<{ acknowledged: boolean }>()
  calls.refreshProvidersSnapshot.mockReturnValueOnce(answered.promise)
  const earlier = catalog.refresh(query, new AbortController().signal)
  await settle()
  leases[0]!.lost.abort()
  await until(stream, entry => entry.availability === 'unreachable')
  await until(stream, entry => entry.login === 'authenticated')
  answered.resolve({ acknowledged: true })
  // The connection it began on is gone, so it asks no view on the new one to check again.
  await assert.rejects(earlier, (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
  push([providerSnapshot({ status: 'error' })], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'error')
  assert.equal(calls.inspectProviderInstallation.mock.calls.length, 2)
})

test('installing the command and enabling the source are both noticed without reopening the view', async () => {
  const { stream, catalog, state, push, calls } = await follow(({ state }) => {
    state.installation = { inspection: { status: 'not_installed' } }
  })
  assert.equal(entryOf(await next(stream)).availability, 'not-installed')
  state.installation = { inspection: { status: 'installed', version: '2.1.327' } }
  await catalog.refresh(query, new AbortController().signal)
  await next(stream)
  await next(stream)
  assert.equal(entryOf(await next(stream)).version, '2.1.327')
  push([providerSnapshot({ enabled: false })], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'disabled')
  state.diagnostic = signedOut
  push([providerSnapshot({ enabled: false, status: 'loading' })], cwd)
  push([providerSnapshot()], cwd)
  await next(stream)
  await next(stream)
  assert.equal(entryOf(await next(stream)).login, 'signed-out')
  assert.equal(calls.inspectProviderInstallation.mock.calls.length, 3)
})

test('a check overtaken by a refresh or a disabled source is never published', async () => {
  const { stream, catalog, calls, push } = await follow()
  const first = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(first.promise)
  await next(stream)
  const pending = next(stream)
  await settle()
  await catalog.refresh(query, new AbortController().signal)
  first.resolve({ diagnostic: signedOut })
  assert.deepEqual([entryOf(await pending).availability, entryOf(await next(stream)).login], ['loading', 'checking'])
  assert.equal(entryOf(await next(stream)).login, 'authenticated')
  const second = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(second.promise)
  await catalog.refresh(query, new AbortController().signal)
  assert.equal(entryOf(await next(stream)).login, 'checking')
  assert.equal(entryOf(await next(stream)).availability, 'ready')
  const reading = next(stream)
  await settle()
  push([providerSnapshot({ enabled: false })], cwd)
  second.resolve({ diagnostic: 'authenticated' })
  assert.deepEqual(entryOf(await reading).availability, 'disabled')
})

test('a refresh whose connection is lost before it starts never asks for it', async () => {
  const { catalog, calls, leases, probes } = setup()
  const answer = Promise.withResolvers<undefined>()
  const read = calls.getProvidersSnapshot.getMockImplementation()!
  calls.getProvidersSnapshot.mockImplementationOnce(async (options) => {
    await answer.promise
    return read(options)
  })
  const refreshing = catalog.refresh(query, new AbortController().signal)
  await settle()
  leases[0]!.lost.abort()
  answer.resolve(undefined)
  await assert.rejects(refreshing, (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
  assert.equal(calls.refreshProvidersSnapshot.mock.calls.length, 0)
  assert.deepEqual(probes, [])
  assert.equal(leases[0]!.released, 1)
})

test('a lease already lost when it is handed out is released at once and reported unreachable', async () => {
  const { catalog, acquire, leases, calls } = setup()
  const handOut = acquire.getMockImplementation()!
  acquire.mockImplementationOnce(async (signal: AbortSignal) => {
    const lease = await handOut(signal)
    leases[0]!.lost.abort()
    return lease
  })
  const stream = catalog.follow(query, new AbortController().signal)
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  assert.equal(leases[0]!.released, 1)
  assert.equal(calls.subscribe.mock.calls.length, 0)
})

test('a reader that leaves while parked on a frame leaves the live views at once', async () => {
  const { stream, controller, catalog } = await follow()
  const views = catalog['views']
  assert.equal(views.size, 1)
  controller.abort()
  assert.equal(views.size, 0)
  assert.equal((await stream.next()).done, true)
})

test('a source disabled between the steps of a check starts no further command', async () => {
  const early = await follow()
  early.push([providerSnapshot({ enabled: false })], cwd)
  assert.equal(entryOf(await next(early.stream)).availability, 'disabled')
  assert.equal(early.calls.inspectProviderInstallation.mock.calls.length, 0)
  const late = await follow()
  assert.equal(entryOf(await next(late.stream)).login, 'checking')
  late.push([providerSnapshot({ enabled: false })], cwd)
  assert.equal(entryOf(await next(late.stream)).availability, 'disabled')
  assert.equal(late.calls.getProviderDiagnostic.mock.calls.length, 0)
})

test('an inspection that fails because its connection was lost is not reported', async () => {
  const { stream, calls, leases, report } = await follow()
  calls.inspectProviderInstallation.mockImplementationOnce(async () => {
    leases[0]!.lost.abort()
    throw new Error('connection closed')
  })
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  assert.equal(report.mock.calls.length, 0)
})

test('an account read for one directory updates every live view on the connection, and leaving drops the listener', async () => {
  const { catalog, state, account, stream, controller } = await follow()
  const other = catalog.follow({ hostId, cwd: '/work/other' }, new AbortController().signal)
  await until(stream, entry => entry.login === 'authenticated')
  await until(other, entry => entry.login === 'authenticated')
  state.diagnostic = signedOut
  await catalog.refresh(query, new AbortController().signal)
  await until(stream, entry => entry.login === 'signed-out')
  // The other directory was not refreshed and runs no check of its own, yet it shows the same account.
  assert.equal((await until(other, entry => entry.login === 'signed-out')).availability, 'ready')
  const listeners = account['listeners']
  assert.equal(listeners.size, 2)
  controller.abort()
  assert.equal(listeners.size, 1)
})

test('a view that resumes after its connection was replaced makes the newer connection read nothing again', async () => {
  const { stream, state, push, calls, account, acquire, leases, first } = await follow(({ state }) => {
    state.entries = [providerSnapshot({ enabled: false })]
  })
  assert.equal(entryOf(first).availability, 'disabled')
  // Enabled again, the source owes a check that starts the account over; the view parks on its loading frame.
  push([providerSnapshot()], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  leases[0]!.lost.abort()
  const signal = new AbortController().signal
  const newer = new Guard(await acquire(signal), signal)
  state.diagnostic = signedOut
  assert.equal(await account.login(newer), 'signed-out')
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  assert.equal(await account.login(newer), 'signed-out')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 1)
})

test('the command of a connection is asked once for every view, and again after a refresh', async () => {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const answers = [{ version: '1.0.0' }, { problem: 'signed-out' as const }]
  const check = vi.fn(() => Promise.resolve(answers[Math.min(check.mock.calls.length, answers.length) - 1]!))
  const supplier = { id: brandString<SupplierId>('work'), label: 'Work', models: [], environment: () => Promise.resolve({}), check }
  const agent = { ...scripted, suppliers: [supplier] }
  const catalog = new PaseoCatalog(runtime, agent, new PaseoAccount(runtime, agent, vi.fn()), vi.fn())
  const controller = new AbortController()
  const workOf = (entry: AgentReport) => entry.suppliers.find(({ id }) => id === supplier.id)
  const views = [query, { hostId }].map(target => catalog.follow(target, controller.signal))
  for (const view of views) await until(view, entry => workOf(entry)?.version === '1.0.0')
  assert.equal(check.mock.calls.length, 1)
  await catalog.refresh(query, controller.signal)
  await until(views[0]!, entry => workOf(entry)?.problem === 'signed-out')
  assert.equal(check.mock.calls.length, 2)
  controller.abort()
})

test('a command that did not answer is asked again by the next reader and on request, once at a time, until it does', async () => {
  const paseo = fakePaseo()
  const { runtime } = fakeRuntime(paseo.client)
  const report = vi.fn()
  let isBroken = true
  const held: (() => void)[] = []
  const check = vi.fn(async () => {
    if (check.mock.calls.length > 1) await new Promise<void>((resolve) => { held.push(resolve) })
    if (check.mock.calls.length === 2) throw new Error('not even started')
    return isBroken ? { problem: 'command-failed' as const } : { version: '1.0.0' }
  })
  const id = brandString<SupplierId>('work')
  const agent = { ...scripted, suppliers: [{ id, label: 'Work', models: [], environment: () => Promise.resolve({}), check }] }
  const catalog = new PaseoCatalog(runtime, agent, new PaseoAccount(runtime, agent, vi.fn()), report)
  const controller = new AbortController()
  const workOf = (entry: AgentReport) => entry.suppliers.find(supplier => supplier.id === id)
  const first = catalog.follow(query, controller.signal)
  const broken = await until(first, entry => workOf(entry)?.problem === 'command-failed')
  // It holds no message back: whether it starts now is only known by starting it.
  assert.equal(workOf(broken)?.status, 'ready')
  catalog.recheck(brandString<SupplierId>('other'))
  assert.equal(check.mock.calls.length, 1)
  catalog.recheck(id)
  catalog.recheck()
  assert.equal(check.mock.calls.length, 2)
  held.shift()!()
  await settle()
  assert.equal(report.mock.calls.length, 1)
  // Another reader of the catalog asks as well, and both see what it finds.
  isBroken = false
  const second = catalog.follow({ hostId }, controller.signal)
  await until(second, entry => workOf(entry)?.problem === 'command-failed')
  await vi.waitFor(() => { assert.equal(check.mock.calls.length, 3) })
  catalog.recheck()
  assert.equal(check.mock.calls.length, 3)
  held.shift()!()
  for (const view of [first, second]) await until(view, entry => workOf(entry)?.version === '1.0.0' && workOf(entry)?.problem === undefined)
  catalog.recheck()
  assert.equal(check.mock.calls.length, 3)
  controller.abort()
})

test('a question about the account that hangs is over in time, and its late answer is shown', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => { vi.useRealTimers() })
  const held = Promise.withResolvers<{ diagnostic: string }>()
  const { stream } = await follow(({ calls }) => { calls.getProviderDiagnostic.mockReturnValueOnce(held.promise) })
  assert.equal(entryOf(await next(stream)).login, 'checking')
  const coming = next(stream)
  await settle()
  vi.advanceTimersByTime(10_000)
  const unsure = entryOf(await coming)
  assert.deepEqual([unsure.login, unsure.suppliers[0]?.problem, unsure.capabilities.includes('create')], ['unknown', undefined, true])
  held.resolve({ diagnostic: signedOut })
  assert.equal(entryOf(await next(stream)).suppliers[0]?.problem, signedOut)
})

const workId = brandString<SupplierId>('work')

test('a command said to be signed out that can no longer be asked is not held to that, and is asked with what every Session gets', async () => {
  const { runtime } = fakeRuntime(fakePaseo().client)
  const failure = new Error('the keychain is locked')
  const check = vi.fn((_shared: Readonly<Record<string, string>>) => Promise.resolve({ version: '1.0.0', problem: 'signed-out' as const }))
  const supplier = { id: workId, label: 'Work', models: [], environment: () => Promise.resolve({}), check }
  const agent = { ...scripted, suppliers: [supplier], place: { environment: () => Promise.resolve({ HTTPS_PROXY: 'http://127.0.0.1:1' }) } }
  const report = vi.fn()
  const catalog = new PaseoCatalog(runtime, agent, new PaseoAccount(runtime, agent, vi.fn()), report)
  const controller = new AbortController()
  const problemOf = (entry: AgentReport) => entry.suppliers.find(({ id }) => id === workId)?.problem
  const view = catalog.follow(query, controller.signal)
  await until(view, entry => problemOf(entry) === 'signed-out')
  assert.deepEqual(check.mock.calls, [[{ HTTPS_PROXY: 'http://127.0.0.1:1' }]])
  check.mockRejectedValueOnce(failure)
  catalog.recheck()
  await until(view, entry => problemOf(entry) === 'command-failed')
  assert.deepEqual(report.mock.calls, [[failure]])
  controller.abort()
})

test('a missing sign-in is not told where the agent may run without one, and is elsewhere', async () => {
  const paseo = fakePaseo()
  paseo.state.diagnostic = signedOut
  const { runtime } = fakeRuntime(paseo.client)
  const supplier = {
    id: workId, label: 'Work', models: [], environment: () => Promise.resolve({}), command: ['/bin/work'] as const,
    check: () => Promise.resolve({ problem: 'signed-out' as const }),
  }
  const mayRunSignedOut = (directory: string | undefined) => Promise.resolve(directory === cwd)
  const agent = { ...scripted, suppliers: [supplier], mayRunSignedOut }
  const catalog = new PaseoCatalog(runtime, agent, new PaseoAccount(runtime, agent, vi.fn()), vi.fn())
  const controller = new AbortController()
  const seen = async (target: CatalogQuery) => {
    const view = catalog.follow(target, controller.signal)
    const { login, suppliers } = await until(view, ({ login: found }) => found !== 'checking' && found !== 'not-applicable')
    return [login, ...suppliers.map(({ problem }) => problem)]
  }
  assert.deepEqual(await seen({ hostId }), [signedOut, signedOut, signedOut])
  assert.deepEqual(await seen(query), ['unknown', undefined, undefined])
  controller.abort()
})
