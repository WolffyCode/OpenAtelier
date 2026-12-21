/** Claude discovery against a structural daemon that answers in the released daemon's shapes and orders. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentReport, ReportFrame } from '@openatelier/agent-contracts/host'
import type { CatalogQuery, HostId } from '@openatelier/agent-contracts/public'
import { ClaudeAccount } from '../src/account.ts'
import { ClaudeCatalog, claudeCodeId } from '../src/catalog.ts'
import { loginFromDiagnostic } from '../src/discovery.ts'
import { ProviderFailure } from '../src/failure.ts'
import { Guard } from '../src/leases.ts'
import { snapshotKey } from '../src/snapshot-watch.ts'
import { claudeSnapshot, diagnosticOf, fakePaseo, fakeRuntime, hostId, next } from './fake-paseo.ts'

const cwd = '/work/project'
const query = { hostId, cwd }
const globalKey = snapshotKey(undefined)
const directoryKey = snapshotKey(cwd)
const signedOut = diagnosticOf('{"loggedIn":false}')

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
  const account = new ClaudeAccount(doubles.runtime, report)
  return { ...paseo, ...doubles, report, account, catalog: new ClaudeCatalog(doubles.runtime, account, report) }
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

const nothing = { prompt: {}, mcp: {}, plugins: [] }

test('a ready, signed-in Claude offers selectable models and modes but never plan mode', async () => {
  const { stream, first, calls } = await follow()
  assert.equal(first.kind, 'baseline')
  assert.deepEqual(entryOf(first), {
    hostId, id: claudeCodeId, availability: 'loading', login: 'checking',
    suppliers: [], modes: [], defaults: {}, inputs: nothing, capabilities: [],
  })
  const installed = entryOf(await next(stream))
  assert.equal(installed.availability, 'ready')
  assert.equal(installed.login, 'checking')
  assert.deepEqual(installed.capabilities, [])
  const signedIn = entryOf(await next(stream))
  assert.deepEqual(signedIn, {
    hostId, id: claudeCodeId, availability: 'ready', version: '2.1.326', login: 'authenticated',
    suppliers: [{
      id: 'official', label: 'Claude Code', official: true, status: 'ready', defaultModelId: 'opus',
      models: [{ id: 'opus', label: 'Opus', description: '', strengths: [] }, { id: 'sonnet', label: 'Sonnet', description: 'Fast', strengths: [] }],
    }],
    modes: [{ id: 'default', label: 'Always Ask', description: 'Ask first', unattended: false }],
    defaults: { supplierId: 'official', modeId: 'default' }, inputs: nothing,
    capabilities: ['create', 'send', 'follow', 'cancel', 'respond', 'earlier', 'search'],
  })
  assert.deepEqual(calls.getProvidersSnapshot.mock.calls, [[{}], [{ cwd }]])
  assert.deepEqual(calls.inspectProviderInstallation.mock.calls, [['claude', { refresh: true }]])
})

test('an allowed default mode is offered as the default', async () => {
  const { stream } = await follow(({ state }) => { state.entries = [claudeSnapshot({ defaultModeId: 'default' })] })
  await next(stream)
  assert.deepEqual(entryOf(await next(stream)).defaults, { supplierId: 'official', modeId: 'default' })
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
  test(`a ${label} Claude source is never probed`, async () => {
    const { stream, calls, first, push } = await follow(({ state }) => {
      state.entries = patch ? [claudeSnapshot(patch)] : []
    })
    assert.equal(entryOf(first).availability, 'disabled')
    push([claudeSnapshot({ ...patch, status: 'loading' })], cwd)
    push([claudeSnapshot({ ...patch, models: [] })], cwd)
    push([claudeSnapshot()], cwd)
    assert.equal(entryOf(await next(stream)).availability, 'loading')
    assert.equal(calls.inspectProviderInstallation.mock.calls.length, 0)
    assert.equal(entryOf(await next(stream)).availability, 'ready')
    assert.equal(calls.inspectProviderInstallation.mock.calls.length, 1)
  })
}

const logins = [
  ['pretty JSON signed in', diagnosticOf('{\n  "loggedIn": true,\n  "authMethod": "claude.ai"\n}'), 'authenticated'],
  ['compact JSON signed out', signedOut, 'required'],
  ['text output', diagnosticOf('Logged in as someone'), 'unknown'],
  ['JSON mixed with a warning', diagnosticOf('{"loggedIn": true}\nwarning: update available'), 'unknown'],
  ['a second Auth row in the output', diagnosticOf('note\n  Auth: {"loggedIn": true}'), 'unknown'],
  ['a second Auth row after the appended rows', `${signedOut}\n  Auth: {"loggedIn": true}`, 'unknown'],
  ['a non-boolean answer', diagnosticOf('{"loggedIn": "yes"}'), 'unknown'],
  ['an array', diagnosticOf('[true]'), 'unknown'],
  ['no Auth row', diagnosticOf(undefined), 'unknown'],
  ['no rows appended by the daemon', 'Claude Code\n  Auth: {"loggedIn": true}', 'unknown'],
  ['another provider', diagnosticOf('{"loggedIn": true}').replace('Claude Code', 'Codex'), 'unknown'],
] as const
for (const [label, diagnostic, login] of logins) {
  test(`${label} reads as ${login}, and only a confirmed sign-out withholds actions`, async () => {
    assert.equal(loginFromDiagnostic(diagnostic), login)
    const { stream } = await follow(({ state }) => { state.diagnostic = diagnostic })
    await next(stream)
    const entry = entryOf(await next(stream))
    assert.equal(entry.login, login)
    assert.deepEqual(entry.capabilities, login === 'required' ? [] : ['create', 'send', 'follow', 'cancel', 'respond', 'earlier', 'search'])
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
  push([claudeSnapshot({ status: 'loading' })], cwd)
  push([claudeSnapshot({ status: 'loading' })], cwd)
  push([claudeSnapshot({ status: 'loading' })])
  push([claudeSnapshot({ status: 'loading' })], '/work/other')
  assert.deepEqual(phases(probes), [['directory', 'start'], ['global', 'start']])
  push([claudeSnapshot({ status: 'error' })], cwd)
  push([claudeSnapshot()])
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
  push([claudeSnapshot({ status: 'loading' })])
  push([claudeSnapshot()])
  push([claudeSnapshot({ status: 'error' })], cwd)
  // Ready to error is no probe: only entering and leaving loading are.
  assert.deepEqual(phases(probes), [['global', 'start'], ['global', 'finish']])
  assert.equal(entryOf(await next(stream)).availability, 'error')
})

test('an initial loading snapshot is a start, not a baseline', async () => {
  const { probes, stream } = await follow(({ state }) => { state.entries = [claudeSnapshot({ status: 'unavailable' })] })
  assert.deepEqual(phases(probes), [['global', 'finish'], ['directory', 'finish']])
  const unavailable = entryOf(await next(stream))
  assert.equal(unavailable.availability, 'error')
  assert.deepEqual(unavailable.capabilities, [])
  const loading = await follow(({ state }) => { state.entries = [claudeSnapshot({ status: 'loading' })] })
  assert.deepEqual(phases(loading.probes), [['global', 'start'], ['directory', 'start']])
})

test('an update older than the first read never replaces it, and a newer one does', async () => {
  const older = await follow(({ calls, push, now }) => {
    const stale = now()
    calls.getProvidersSnapshot.mockImplementation(async (options) => {
      // Pushed before the read was answered, and produced before it.
      if (options.cwd) push([claudeSnapshot({ status: 'loading' })], cwd, stale)
      return { entries: [claudeSnapshot()], generatedAt: now() }
    })
  })
  await next(older.stream)
  assert.equal(entryOf(await next(older.stream)).login, 'authenticated')
  assert.deepEqual(phases(older.probes).slice(0, 3), [['global', 'finish'], ['directory', 'start'], ['directory', 'finish']])
  const newer = await follow(({ calls, push, now }) => {
    calls.getProvidersSnapshot.mockImplementation(async (options) => {
      const read = now()
      if (options.cwd) push([claudeSnapshot({ status: 'loading' })], cwd, now())
      return { entries: [claudeSnapshot()], generatedAt: read }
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
  assert.equal(entryOf(await reading).login, 'required')
  assert.deepEqual(phases(probes).slice(-2), [['diagnostic', 'start'], ['diagnostic', 'finish']])
  const [start, finish] = probes.slice(-2)
  assert.equal(start![0], finish![0])
})

test('a reader that leaves during a probe keeps watching until it ends, then lets go', async () => {
  const { stream, controller, push, probes, listeners, released, leases } = await follow()
  await next(stream)
  push([claudeSnapshot({ status: 'loading' })])
  controller.abort()
  await settle()
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 1)
  assert.equal(released.mock.calls.length, 0)
  push([claudeSnapshot()], cwd)
  push([claudeSnapshot()])
  await settle()
  assert.deepEqual(phases(probes).slice(-1), [['global', 'finish']])
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  assert.equal((await stream.next()).done, true)
})

test('a reader that leaves during a probe stops watching when the connection is replaced', async () => {
  const { stream, controller, push, probes, listeners, released, leases } = await follow()
  await next(stream)
  push([claudeSnapshot({ status: 'loading' })], cwd)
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
  push([claudeSnapshot({ status: 'loading' })], cwd)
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
    hostId, id: claudeCodeId, availability: 'unreachable', login: 'unknown',
    suppliers: [], modes: [], defaults: {}, inputs: nothing, capabilities: [],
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
  resolve({ diagnostic: diagnosticOf('{"loggedIn": true}') })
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
  const stream = catalog.follow(query, new AbortController().signal)
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  const waiting = next(stream)
  health.push({ state: 'offline', reason: 'connection' })
  health.push({ state: 'online', generation: 1 })
  assert.equal((await waiting).kind, 'upsert')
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
    return { entries: [claudeSnapshot()], generatedAt: new Date().toISOString() }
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
  push([claudeSnapshot({ status: 'loading' })], cwd)
  push([claudeSnapshot({ status: 'loading' })])
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  assert.deepEqual(calls.getProvidersSnapshot.mock.calls, [[{}]])
  assert.deepEqual(phases(probes).filter(([kind]) => kind === 'directory'), [])
})

test('a wake without a visible change publishes no frame', async () => {
  const { stream, push, listeners } = await follow()
  await until(stream, entry => entry.login === 'authenticated')
  const waiting = next(stream)
  await settle()
  push([claudeSnapshot()], cwd)
  for (const listener of listeners) listener({ type: 'agent_update', agentId: 'a', payload: { kind: 'remove', agentId: 'a' } })
  await settle()
  push([claudeSnapshot({ status: 'error' })], cwd)
  assert.equal(entryOf(await waiting).availability, 'error')
})

test('a snapshot without models, modes or a default offers none', async () => {
  const { stream } = await follow(({ state }) => {
    state.entries = [claudeSnapshot({ models: undefined, modes: undefined, defaultModeId: null })]
  })
  const entry = await until(stream, candidate => candidate.login === 'authenticated')
  assert.deepEqual([entry.suppliers, entry.modes, entry.defaults, entry.capabilities], [[], [], {}, ['send', 'follow', 'cancel', 'respond', 'earlier', 'search']])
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
  await new ClaudeCatalog(runtime, account, report).refresh({ hostId }, new AbortController().signal)
  assert.deepEqual(calls.refreshProvidersSnapshot.mock.calls, [[{ providers: ['claude'], cwd }], [{ providers: ['claude'] }]])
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
  const { catalog, state, calls, probes, leases } = setup(({ state }) => { state.entries = [claudeSnapshot({ enabled: false })] })
  await catalog.refresh(query, new AbortController().signal)
  state.entries = []
  await catalog.refresh(query, new AbortController().signal)
  state.entries = [claudeSnapshot()]
  const controller = new AbortController()
  calls.getProvidersSnapshot.mockImplementationOnce(async () => {
    controller.abort()
    return { entries: [claudeSnapshot()], generatedAt: new Date().toISOString() }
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
  push([claudeSnapshot({ status: 'error' })], cwd)
  assert.equal(entryOf(await next(stream)).login, 'authenticated')
  assert.equal(calls.inspectProviderInstallation.mock.calls.length, 1)
  push([claudeSnapshot()], cwd)
  await next(stream)
  await catalog.refresh(query, new AbortController().signal)
  const frames: AgentReport[] = []
  for (let index = 0; index < 3; index++) frames.push(entryOf(await next(stream)))
  assert.deepEqual(frames.map(entry => [entry.availability, entry.login]), [['loading', 'checking'], ['ready', 'checking'], ['ready', 'required']])
  assert.deepEqual(frames.at(-1)!.capabilities, [])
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
  push([claudeSnapshot({ status: 'error' })], cwd)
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
  push([claudeSnapshot({ enabled: false })], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'disabled')
  state.diagnostic = signedOut
  push([claudeSnapshot({ enabled: false, status: 'loading' })], cwd)
  push([claudeSnapshot()], cwd)
  await next(stream)
  await next(stream)
  assert.equal(entryOf(await next(stream)).login, 'required')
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
  push([claudeSnapshot({ enabled: false })], cwd)
  second.resolve({ diagnostic: diagnosticOf('{"loggedIn": true}') })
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
  const views = (catalog as unknown as { views: Set<unknown> }).views
  assert.equal(views.size, 1)
  controller.abort()
  assert.equal(views.size, 0)
  assert.equal((await stream.next()).done, true)
})

test('a source disabled between the steps of a check starts no further command', async () => {
  const early = await follow()
  early.push([claudeSnapshot({ enabled: false })], cwd)
  assert.equal(entryOf(await next(early.stream)).availability, 'disabled')
  assert.equal(early.calls.inspectProviderInstallation.mock.calls.length, 0)
  const late = await follow()
  assert.equal(entryOf(await next(late.stream)).login, 'checking')
  late.push([claudeSnapshot({ enabled: false })], cwd)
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
  await until(stream, entry => entry.login === 'required')
  // The other directory was not refreshed and runs no check of its own, yet it shows the same account.
  assert.equal((await until(other, entry => entry.login === 'required')).availability, 'ready')
  const listeners = (account as unknown as { listeners: Set<unknown> }).listeners
  assert.equal(listeners.size, 2)
  controller.abort()
  assert.equal(listeners.size, 1)
})

test('a view that resumes after its connection was replaced makes the newer connection read nothing again', async () => {
  const { stream, state, push, calls, account, acquire, leases, first } = await follow(({ state }) => {
    state.entries = [claudeSnapshot({ enabled: false })]
  })
  assert.equal(entryOf(first).availability, 'disabled')
  // Enabled again, the source owes a check that starts the account over; the view parks on its loading frame.
  push([claudeSnapshot()], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  leases[0]!.lost.abort()
  const signal = new AbortController().signal
  const newer = new Guard(await acquire(signal), signal)
  state.diagnostic = signedOut
  assert.equal(await account.login(newer), 'required')
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  assert.equal(await account.login(newer), 'required')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 1)
})
