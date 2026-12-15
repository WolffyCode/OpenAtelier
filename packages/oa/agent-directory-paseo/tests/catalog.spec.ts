/** Claude discovery against a structural daemon: entry mapping, probe reports and connection changes. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { AgentEntry, CatalogFrame } from '@openatelier/agent-contracts/public'
import { ClaudeCatalog, claudeCodeId } from '../src/catalog.ts'
import { ProviderFailure } from '../src/failure.ts'
import { claudeSnapshot, fakePaseo, fakeRuntime, hostId, next } from './fake-paseo.ts'

const cwd = '/work/project'
const query = { hostId, cwd }

function entryOf(frame: CatalogFrame): AgentEntry {
  if (frame.kind === 'baseline') return frame.entries[0]!
  if (frame.kind === 'upsert') return frame.entry
  throw new Error('unexpected removal')
}

/** @returns The stream, its first frame and the doubles behind it. */
async function follow(prepare: (paseo: ReturnType<typeof fakePaseo>) => void = () => {}) {
  const paseo = fakePaseo()
  prepare(paseo)
  const doubles = fakeRuntime(paseo.client)
  const controller = new AbortController()
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  const first = await next(stream)
  return { ...paseo, ...doubles, controller, stream, first }
}

test('a ready, signed-in Claude offers selectable models and modes but never plan mode', async () => {
  const { stream, first, calls } = await follow()
  assert.equal(first.kind, 'baseline')
  assert.deepEqual({ ...entryOf(first), models: [], modes: [] }, {
    hostId, id: claudeCodeId, label: 'Claude Code', availability: 'loading', login: 'checking',
    models: [], modes: [], defaults: {}, capabilities: [],
  })
  const installed = entryOf(await next(stream))
  assert.equal(installed.availability, 'ready')
  assert.equal(installed.login, 'checking')
  assert.deepEqual(installed.capabilities, ['create', 'send'])
  const signedIn = entryOf(await next(stream))
  assert.deepEqual(signedIn, {
    hostId, id: claudeCodeId, label: 'Claude Code', availability: 'ready', version: '2.1.326', login: 'authenticated',
    models: [{ id: 'opus', label: 'Opus', description: '' }, { id: 'sonnet', label: 'Sonnet', description: 'Fast' }],
    modes: [{ id: 'default', label: 'Always Ask', description: 'Ask first' }],
    defaults: { modelId: 'opus' },
    capabilities: ['create', 'send'],
  })
  assert.deepEqual(calls.getProvidersSnapshot.mock.calls, [[{ cwd }]])
  assert.deepEqual(calls.inspectProviderInstallation.mock.calls, [['claude', { refresh: true }]])
})

test('an allowed default mode is offered as the default', async () => {
  const { stream } = await follow(({ state }) => { state.entries = [claudeSnapshot({ defaultModeId: 'default' })] })
  await next(stream)
  assert.deepEqual(entryOf(await next(stream)).defaults, { modelId: 'opus', modeId: 'default' })
})

test('a missing command is not-installed and never asks for the account', async () => {
  const { stream, calls } = await follow(({ state }) => { state.installation = { inspection: { status: 'not_installed' } } })
  const missing = entryOf(await next(stream))
  assert.equal(missing.availability, 'not-installed')
  assert.equal(missing.login, 'not-applicable')
  assert.deepEqual(missing.capabilities, [])
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
})

test('a failed inspection is an error, distinct from a missing command', async () => {
  const { stream, calls } = await follow(({ state }) => { state.inspectionError = 'timed out' })
  assert.equal(entryOf(await next(stream)).availability, 'error')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
})

for (const [label, patch] of [['disabled', { enabled: false }], ['absent', undefined]] as const) {
  test(`a ${label} Claude source is never probed`, async () => {
    const { stream, calls, first } = await follow(({ state }) => {
      state.entries = patch ? [claudeSnapshot(patch)] : []
    })
    assert.equal(entryOf(first).availability, 'disabled')
    assert.equal(entryOf(await next(stream)).availability, 'disabled')
    assert.equal(calls.inspectProviderInstallation.mock.calls.length, 0)
    assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
  })
}

const logins = [
  ['signed out', 'Claude Code\n  Auth: {"loggedIn": false}', 'required'],
  ['text output', 'Claude Code\n  Auth: Logged in as someone', 'unknown'],
  ['no auth row', 'Claude Code\n  Binary: claude', 'unknown'],
  ['a non-boolean answer', 'Claude Code\n  Auth: {"loggedIn": "yes"}', 'unknown'],
  ['a non-object answer', 'Claude Code\n  Auth: true', 'unknown'],
] as const
for (const [label, diagnostic, login] of logins) {
  test(`${label} reads as ${login}`, async () => {
    const { stream } = await follow(({ state }) => { state.diagnostic = diagnostic })
    await next(stream)
    const entry = entryOf(await next(stream))
    assert.equal(entry.login, login)
    assert.deepEqual(entry.capabilities, login === 'required' ? [] : ['create', 'send'])
  })
}

test('a wrapper without a reported version is still installed', async () => {
  const { stream } = await follow(({ state }) => { state.installation = { inspection: { status: 'installed' } } })
  await next(stream)
  assert.equal('version' in entryOf(await next(stream)), false)
})

test('snapshot loading reports one start, its end reports a finish, and other directories are ignored', async () => {
  const { stream, push, probes, leases } = await follow()
  await next(stream)
  await next(stream)
  const generation = leases[0]!.generation
  const [[key]] = probes as [[string]]
  assert.match(key, /^snapshot:[0-9a-f]{16}$/)
  assert.ok(!key.includes('work'))
  assert.deepEqual(probes, [[key, generation, 'finish']])
  push([claudeSnapshot()], '/other')
  push([claudeSnapshot({ status: 'loading' })], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  push([claudeSnapshot({ status: 'loading' })], cwd)
  await next(stream)
  push([claudeSnapshot({ status: 'error' })], cwd)
  const failed = entryOf(await next(stream))
  assert.equal(failed.availability, 'error')
  assert.deepEqual(failed.capabilities, [])
  push([], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'disabled')
  assert.deepEqual(probes.map(([, , phase]) => phase), ['finish', 'start', 'finish', 'finish'])
})

test('an initial loading snapshot is a start, not a baseline', async () => {
  const { probes, stream } = await follow(({ state }) => { state.entries = [claudeSnapshot({ status: 'unavailable' })] })
  assert.deepEqual(probes.map(([, , phase]) => phase), ['finish'])
  const unavailable = entryOf(await next(stream))
  assert.equal(unavailable.availability, 'error')
  assert.deepEqual(unavailable.capabilities, [])
  const loading = await follow(({ state }) => { state.entries = [claudeSnapshot({ status: 'loading' })] })
  assert.deepEqual(loading.probes.map(([, , phase]) => phase), ['start'])
})

test('a lost lease reports the agent unreachable, then a new lease resumes with upserts', async () => {
  const { stream, leases, listeners, released, acquire } = await follow()
  await next(stream)
  await next(stream)
  leases[0]!.lost.abort()
  const lost = await next(stream)
  assert.equal(lost.kind, 'upsert')
  assert.deepEqual(entryOf(lost), {
    hostId, id: claudeCodeId, label: 'Claude Code', availability: 'unreachable', login: 'unknown',
    models: [], modes: [], defaults: {}, capabilities: [],
  })
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
  const resumed = await next(stream)
  assert.equal(resumed.kind, 'upsert')
  assert.equal(acquire.mock.calls.length, 2)
})

test('an unavailable runtime waits for another lease to bring it online', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  doubles.failures.push(new Error('connection refused'))
  const controller = new AbortController()
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  assert.equal(entryOf(await next(stream)).availability, 'unreachable')
  const waiting = next(stream)
  doubles.health.push({ state: 'offline', reason: 'connection' })
  doubles.health.push({ state: 'online', generation: 1 })
  assert.equal((await waiting).kind, 'upsert')
  assert.equal(doubles.acquire.mock.calls.length, 2)
})

test('cancelling while waiting for the runtime ends the stream quietly', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  doubles.failures.push(new Error('connection refused'))
  const controller = new AbortController()
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  await next(stream)
  const waiting = stream.next()
  controller.abort()
  assert.equal((await waiting).done, true)
})

test('a broken health stream is reported as offline', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  doubles.failures.push(new Error('connection refused'))
  doubles.runtime.observe = () => ({
    [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('closed')) }),
  })
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, new AbortController().signal)
  await next(stream)
  await assert.rejects(stream.next(), (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
})

test('a health stream that ends without coming online retries the lease', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  doubles.failures.push(new Error('connection refused'))
  doubles.runtime.observe = () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) })
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, new AbortController().signal)
  await next(stream)
  assert.equal((await next(stream)).kind, 'upsert')
})

test('cancelling before any lease ends the stream without a frame', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const controller = new AbortController()
  controller.abort()
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  assert.equal((await stream.next()).done, true)
})

test('cancelling a live stream releases the lease, the listener and the event interest', async () => {
  const { stream, controller, leases, listeners, released } = await follow()
  await next(stream)
  await next(stream)
  const ending = stream.next()
  controller.abort()
  assert.equal((await ending).done, true)
  assert.equal(leases[0]!.released, 1)
  assert.equal(listeners.size, 0)
  assert.equal(released.mock.calls.length, 1)
})

test('a snapshot failure on a live connection ends the stream with that error', async () => {
  const failure = new Error('snapshot failed')
  const paseo = fakePaseo()
  paseo.state.snapshotFailure = failure
  const doubles = fakeRuntime(paseo.client)
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, new AbortController().signal)
  await assert.rejects(stream.next(), failure)
  assert.equal(doubles.leases[0]!.released, 1)
})

test('the global catalog asks for no directory and follows only global updates', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const stream = new ClaudeCatalog(doubles.runtime).follow({ hostId }, new AbortController().signal)
  await next(stream)
  await next(stream)
  await next(stream)
  paseo.push([claudeSnapshot({ status: 'loading' })], cwd)
  paseo.push([claudeSnapshot({ status: 'loading' })])
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  assert.deepEqual(paseo.calls.getProvidersSnapshot.mock.calls, [[{}]])
})

test('an explicit refresh is protected from its start until the daemon answers', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const catalog = new ClaudeCatalog(doubles.runtime)
  paseo.calls.refreshProvidersSnapshot.mockImplementationOnce(async () => {
    assert.deepEqual(doubles.probes, [['refresh:1', 1, 'start']])
    return { acknowledged: true }
  })
  await catalog.refresh(query, new AbortController().signal)
  await catalog.refresh({ hostId }, new AbortController().signal)
  assert.deepEqual(paseo.calls.refreshProvidersSnapshot.mock.calls, [[{ providers: ['claude'], cwd }], [{ providers: ['claude'] }]])
  assert.deepEqual(doubles.probes, [
    ['refresh:1', 1, 'start'], ['refresh:1', 1, 'finish'], ['refresh:2', 2, 'start'], ['refresh:2', 2, 'finish'],
  ])
  assert.deepEqual(doubles.leases.map(lease => lease.released), [1, 1])
})

test('an unacknowledged or failed refresh still closes its probe and lease', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const catalog = new ClaudeCatalog(doubles.runtime)
  paseo.state.acknowledged = false
  await assert.rejects(catalog.refresh(query, new AbortController().signal),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'unknown-result')
  paseo.calls.refreshProvidersSnapshot.mockRejectedValueOnce(new Error('disconnected'))
  await assert.rejects(catalog.refresh(query, new AbortController().signal), /disconnected/)
  assert.deepEqual(doubles.probes.map(([, , phase]) => phase), ['start', 'finish', 'start', 'finish'])
  assert.deepEqual(doubles.leases.map(lease => lease.released), [1, 1])
})

test('a snapshot without models, modes or a default offers none', async () => {
  const { stream } = await follow(({ state }) => {
    state.entries = [claudeSnapshot({ models: undefined, modes: undefined, defaultModeId: null })]
  })
  await next(stream)
  const entry = entryOf(await next(stream))
  assert.deepEqual([entry.models, entry.modes, entry.defaults], [[], [], {}])
})

test('a not-installed entry keeps following snapshot changes without asking for the account', async () => {
  const { stream, push, calls } = await follow(({ state }) => { state.installation = { inspection: { status: 'not_installed' } } })
  await next(stream)
  push([claudeSnapshot({ status: 'loading' })], cwd)
  assert.equal(entryOf(await next(stream)).availability, 'not-installed')
  assert.equal(calls.getProviderDiagnostic.mock.calls.length, 0)
})

test('a request that fails because its connection was lost is not reported as an error', async () => {
  const { stream, leases, calls } = await follow()
  const { promise, reject } = Promise.withResolvers<{ diagnostic: string }>()
  calls.getProviderDiagnostic.mockReturnValueOnce(promise)
  await next(stream)
  const pending = next(stream)
  leases[0]!.lost.abort()
  reject(new Error('connection closed'))
  assert.equal(entryOf(await pending).availability, 'unreachable')
})

test('cancelling the acquisition itself ends the stream without a frame', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  const controller = new AbortController()
  doubles.runtime.acquire = async () => {
    controller.abort()
    throw new Error('aborted')
  }
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  assert.equal((await stream.next()).done, true)
})

test('a health stream that rejects on cancellation ends the stream quietly', async () => {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  doubles.failures.push(new Error('connection refused'))
  const controller = new AbortController()
  doubles.runtime.observe = () => ({
    [Symbol.asyncIterator]: () => ({
      next: () => {
        controller.abort()
        return Promise.reject(new Error('aborted'))
      },
    }),
  })
  const stream = new ClaudeCatalog(doubles.runtime).follow(query, controller.signal)
  await next(stream)
  assert.equal((await stream.next()).done, true)
})

test('a change published while the first snapshot is read is still delivered', async () => {
  const { stream, push, calls } = await follow(({ calls, push }) => {
    calls.getProvidersSnapshot.mockImplementationOnce(async () => {
      push([claudeSnapshot({ status: 'loading' })], cwd)
      return { entries: [claudeSnapshot()] }
    })
  })
  await next(stream)
  await next(stream)
  assert.equal(entryOf(await next(stream)).availability, 'loading')
  assert.equal(calls.getProvidersSnapshot.mock.calls.length, 1)
  push([], cwd)
})
