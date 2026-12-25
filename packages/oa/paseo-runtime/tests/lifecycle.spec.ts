import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, test, vi } from 'vitest'
import { PaseoRuntime } from '../src/runtime.ts'
import { checkedProviders, privateConfig } from '../src/policy.ts'
import { IdentityConflict, type Owner } from '../src/storage.ts'
import { fixture, readJson } from './fixture.ts'

type Journal = { owner: Owner }
type Settings = ReturnType<typeof privateConfig>
/** Claude Code asks the user about a change while it plans as well, instead of having its classifier decide. */

const signal = new AbortController().signal
const deadline = () => performance.now() + 8000
const stopped = { kind: 'stopped' }
const pending = (reason: string) => ({ kind: 'pending', reason })
afterEach(() => { vi.useRealTimers() })

/** @returns Every entry under a directory with its mode, so a made or re-permissioned entry shows. */
function tree(root: string): string[] {
  const entries = readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()
  return entries.map(entry => `${entry} ${statSync(join(root, entry)).mode.toString(8)}`)
}

test('shared launch survives one cancelled waiter and publishes managed local settings', async (context) => {
  const { runtime, starts, stops, configFile, env, record } = fixture(context)
  assert.equal(await runtime.inspect(signal), 'idle')
  assert.deepEqual(await runtime.stop('dispose', deadline(), signal), stopped)
  const changes = runtime.observe(signal)[Symbol.asyncIterator]()
  assert.deepEqual((await changes.next()).value, { state: 'idle' })
  const cancelled = new AbortController()
  const first = runtime.acquire(cancelled.signal)
  const second = runtime.acquire(signal)
  cancelled.abort()
  await assert.rejects(first, /aborted/)
  const lease = await second
  assert.deepEqual((await changes.next()).value, { state: 'starting' })
  assert.deepEqual((await changes.next()).value, { state: 'online', generation: 1 })
  await changes.return!()
  assert.equal(starts.length, 1)
  const [start] = starts
  assert.equal(start!.home, env.PASEO_HOME)
  assert.equal(start!.env.PASEO_HOME, env.PASEO_HOME)
  assert.equal(start!.env.DSH_HOME, undefined)
  assert.equal(start!.desktopManaged, undefined)
  assert.equal(start!.mode, 'managed')
  const config = readJson(configFile) as Settings
  const disabled = { enabled: false }
  assert.deepEqual(config.daemon, {
    listen: join(env.PASEO_HOME, 'daemon.sock'), tools: disabled, usage: disabled, relay: disabled,
    enableTerminalAgentHooks: false, cors: { allowedOrigins: [] },
  })
  assert.deepEqual(config.features, { webUi: disabled, dictation: disabled, voiceMode: disabled })
  assert.equal(config.pluginsEnabled, true)
  // Only the runtime's own plugin, and the daemon refuses to run without it.
  // The daemon's compiler cannot read an application archive, so it gets a copy in the daemon's own directory.
  const path = join(env.PASEO_HOME, 'oa-plugins/openatelier-suppliers')
  const shipped = join(import.meta.dirname, '../plugin')
  assert.deepEqual(readdirSync(path), readdirSync(shipped))
  for (const name of readdirSync(shipped)) assert.deepEqual(readFileSync(join(path, name)), readFileSync(join(shipped, name)))
  assert.deepEqual(config.plugins, { 'openatelier-suppliers': { source: 'directory', path, enabled: true, required: true } })
  assert.deepEqual(config.agents.skills.selection, { mode: 'custom', skills: [] })
  assert.equal(config.agents.resumeOnStartup, false)
  assert.deepEqual(Object.entries(config.agents.providers).filter(([, provider]) => provider.enabled).map(([id]) => id), ['claude'])
  for (const file of [configFile, record]) {
    assert.equal(statSync(file).mode & 0o777, 0o600)
  }
  assert.equal(lease.client, (await runtime.acquire(signal)).client)
  lease.release()
  lease.release()
  assert.equal(stops.length, 0)
  await runtime.freeze(signal)
  await assert.rejects(runtime.acquire(signal), /frozen/)
  runtime.thaw()
  assert.equal(await runtime.inspect(signal), 'idle')
  assert.deepEqual(await runtime.stop('update', deadline(), signal), stopped)
  assert.equal(lease.lost.aborted, true)
  assert.ok(stops[0]! <= 6000)
})

test('twenty sequential launches leave no live lock', async (context) => {
  const { runtime, state, starts } = fixture(context)
  for (let index = 0; index < 20; index++) {
    const lease = await runtime.acquire(signal)
    assert.equal(lease.generation, index + 1)
    assert.deepEqual(await runtime.stop('quit', deadline(), signal), stopped)
    assert.equal(state.lock, null)
  }
  assert.equal(starts.length, 20)
})

test('retry launch once after a bind race', async (context) => {
  const { runtime, state, starts } = fixture(context)
  state.fail = 1
  await runtime.acquire(signal)
  assert.equal(starts.length, 2)
})

test('disconnect aborts old leases and reconnects without a second supervisor', async (context) => {
  const { runtime, listeners, starts, stopLater, targets, unsubscribe } = fixture(context)
  const first = await runtime.acquire(signal)
  listeners[0]!({ status: 'disconnected' })
  assert.ok(first.lost.aborted)
  assert.equal(unsubscribe.mock.calls.length, 1)
  const next = await runtime.acquire(signal)
  assert.equal(targets.length, 2)
  assert.equal(starts.length, 1)
  listeners[0]!({ status: 'disposed' })
  runtime.recordProbe('stale', first.generation, 'finish')
  assert.equal(next.lost.aborted, false)
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), pending('refresh'))
  // Nothing was seen to finish, so the whole protection still lies ahead.
  assert.equal(stopLater.mock.calls[0]?.[2], 65_000)
})

for (const elapsed of [60_000, 64_000, 65_000]) {
  test(`overlaps protect the last completion until ${elapsed}`, async (context) => {
    vi.useFakeTimers()
    const { runtime, stops, record, stopLater, env } = fixture(context)
    const lease = await runtime.acquire(signal)
    runtime.recordProbe('A', lease.generation, 'start')
    runtime.recordProbe('B', lease.generation, 'start')
    runtime.recordProbe('A', lease.generation, 'finish')
    vi.advanceTimersByTime(70_000)
    // The discovery is no work of the user's, so it never holds up an exit.
    assert.equal(await runtime.inspect(signal), 'idle')
    runtime.recordProbe('B', lease.generation, 'finish')
    vi.advanceTimersByTime(elapsed)
    runtime.recordProbe('B', lease.generation, 'finish')
    const result = await runtime.stop('replace', deadline(), signal)
    if (elapsed < 65_000) {
      assert.deepEqual(result, pending('refresh'))
      assert.deepEqual(stops, [])
      assert.equal((readJson(record) as Journal).owner.stage, 'pending')
      assert.deepEqual(stopLater.mock.calls, [[env.PASEO_HOME, record, 65_000 - elapsed]])
    } else {
      assert.equal(stopLater.mock.calls.length, 0)
      assert.deepEqual(result, stopped)
      assert.deepEqual(stops, [6000])
    }
  })
}

test('pending owner reconnects, waits for a baseline and does not stop an active lease', async (context) => {
  vi.useFakeTimers()
  const { runtime, config, stops } = fixture(context)
  await runtime.acquire(signal)
  runtime.recordProbe('probe', 1, 'start')
  await runtime.stop('quit', deadline(), signal)
  const reopened = new PaseoRuntime(config)
  const lease = await reopened.acquire(signal)
  reopened.recordProbe('baseline', lease.generation, 'finish')
  lease.release()
  const user = await reopened.acquire(signal)
  await vi.advanceTimersByTimeAsync(66_000)
  assert.deepEqual(stops, [])
  user.release()
  await vi.advanceTimersByTimeAsync(1)
  assert.deepEqual(stops, [6000])
})

test('a Host that stops while the daemon starts has it ended, or leaves it to be stopped later', async (context) => {
  const starting = (home: ReturnType<typeof fixture>) => {
    const { config, state, lock } = home
    const { startDaemonInstance } = config.control
    const acquired = Promise.withResolvers<undefined>()
    // As Paseo: it ends the supervisor it spawned once cancelled.
    config.control.startDaemonInstance = async (input) => {
      input.onAcquired?.(lock)
      state.lock = { ...lock }
      acquired.resolve(undefined)
      return await new Promise((_, reject) => {
        input.signal?.addEventListener('abort', () => {
          if (state.release) state.lock = null
          if (state.release) reject(input.signal!.reason as Error)
        })
      })
    }
    return { acquired: acquired.promise, restore: () => { config.control.startDaemonInstance = startDaemonInstance } }
  }
  const home = fixture(context)
  const { runtime, config, state, record, stopLater, stops, env, starts } = home
  const { acquired, restore } = starting(home)
  const waiting = assert.rejects(runtime.acquire(signal), /Host is stopping/)
  await acquired
  assert.deepEqual(await runtime.stop('quit', deadline(), signal), stopped)
  await waiting
  assert.deepEqual([stopLater.mock.calls, (readJson(record) as Journal).owner.stage], [[], 'stopped'])
  // It does not end in time. The next Host still reads what is left behind.
  const again = starting(home)
  state.release = false
  void runtime.acquire(signal).catch(() => {})
  await again.acquired
  assert.deepEqual(await runtime.stop('quit', performance.now() + 20, signal), pending('timeout'))
  assert.deepEqual([stopLater.mock.calls, (readJson(record) as Journal).owner.stage], [[[env.PASEO_HOME, record, 0]], 'pending'])
  restore()
  state.lock = null
  state.release = true
  await new PaseoRuntime(config).acquire(signal)
  assert.deepEqual([starts.length, stops], [1, []])
})

for (const { what, reason, fails } of [
  { what: 'stays', reason: 'unconfirmed', fails: undefined },
  { what: 'answers with a failure', reason: 'unconfirmed', fails: new Error('failed') },
  { what: 'does not answer', reason: 'timeout', fails: 'never' },
  { what: 'turns out to be another one', reason: 'identity', fails: new IdentityConflict('replaced') },
] as const) {
  test(`a daemon that ${what} when told to stop is ${reason === 'identity' ? 'left alone' : 'stopped later'}`, async (context) => {
    const { runtime, config, state, record, stopLater, env } = fixture(context)
    await runtime.acquire(signal)
    state.release = false
    if (fails) {
      config.control.stopDaemonInstance = () => (fails === 'never' ? new Promise(() => {}) : Promise.reject(fails))
    }
    const budgetMs = fails === 'never' ? 50 : 8000
    assert.deepEqual(await runtime.stop('quit', performance.now() + budgetMs, signal), pending(reason))
    assert.deepEqual(stopLater.mock.calls, reason === 'identity' ? [] : [[env.PASEO_HOME, record, 0]])
  })
}

test('a daemon taken over but not yet reached is stopped once its discovery is over', async (context) => {
  const { runtime, config, state, record, stopLater, env, stops, targets } = fixture(context)
  await runtime.acquire(signal)
  const next = new PaseoRuntime(config)
  const reached = Promise.withResolvers<undefined>()
  state.connected = reached.promise
  void next.acquire(signal).catch(() => {})
  await vi.waitFor(() => { assert.equal(targets.length, 2) })
  // However the timers fall, the stop spent its time waiting for the connection.
  const early = vi.spyOn(performance, 'now')
  const deadline = performance.now() + 20
  early.mockImplementation(() => deadline - 1)
  assert.deepEqual(await next.stop('quit', deadline, signal), pending('timeout'))
  early.mockRestore()
  assert.deepEqual([stopLater.mock.calls, stops], [[[env.PASEO_HOME, record, 65_000]], []])
  reached.resolve(undefined)
})

test('a first start that fails before there is a daemon leaves the next one free to go on', async (context) => {
  const { config, starts } = fixture(context)
  const { startDaemonInstance } = config.control
  config.control.startDaemonInstance = async () => { throw new Error('no process') }
  await assert.rejects(new PaseoRuntime(config).acquire(signal), /no process/)
  config.control.startDaemonInstance = startDaemonInstance
  await new PaseoRuntime(config).acquire(signal)
  assert.equal(starts.length, 1)
})

test('an expired cutoff leaves the supervisor to be stopped later', async (context) => {
  const { runtime, stops, stopLater } = fixture(context)
  await runtime.acquire(signal)
  assert.deepEqual(await runtime.stop('update', performance.now(), signal), pending('timeout'))
  assert.deepEqual([stops, stopLater.mock.calls.length], [[], 1])
  assert.equal(await runtime.inspect(signal), 'unknown')
  assert.deepEqual(await runtime.stop('update', deadline(), signal), pending('unconfirmed'))
})

test('an unconfirmed stop forbids replacement and uses only the remaining budget', async (context) => {
  const { runtime, state, stops } = fixture(context)
  await runtime.acquire(signal)
  state.release = false
  assert.deepEqual(await runtime.stop('replace', performance.now() + 900, signal), pending('unconfirmed'))
  assert.ok(stops[0]! > 0 && stops[0]! <= 900)
})

test('a reused PID is never stopped or reattached', async (context) => {
  const { runtime, state, stops, targets } = fixture(context)
  await runtime.acquire(signal)
  state.lock!.startedAt = 'different'
  assert.deepEqual(await runtime.stop('update', deadline(), signal), pending('identity'))
  await assert.rejects(runtime.acquire(signal), /ownership/)
  assert.deepEqual(stops, [])
  assert.equal(targets.length, 1)
})

test('leftover terminal markers block replacement', async (context) => {
  const { runtime, env, leftovers } = fixture(context)
  leftovers.terminal = true
  await runtime.acquire(signal)
  const path = join(env.PASEO_HOME, 'terminal-worker')
  mkdirSync(path, { mode: 0o700 })
  writeFileSync(join(path, '123.json'), '{}')
  assert.deepEqual(await runtime.stop('replace', deadline(), signal), pending('unconfirmed'))
  await assert.rejects(runtime.acquire(signal), /not released/)
})

test('a discovery start without a finish is reported once and cleared on disconnect', async (context) => {
  vi.useFakeTimers()
  const { runtime, report, listeners, config } = fixture(context)
  assert.equal(runtime.installationId, config.installationId)
  const lease = await runtime.acquire(signal)
  runtime.recordProbe('stuck', lease.generation, 'start')
  runtime.recordProbe('done', lease.generation, 'start')
  await vi.advanceTimersByTimeAsync(64_999)
  runtime.recordProbe('done', lease.generation, 'finish')
  runtime.recordProbe('stuck', lease.generation, 'start')
  await vi.advanceTimersByTimeAsync(64_999)
  assert.equal(report.mock.calls.length, 0)
  await vi.advanceTimersByTimeAsync(1)
  assert.equal(report.mock.calls.length, 1)
  assert.match(String(report.mock.calls[0]![0]), /stuck has not finished after 65000 ms/)
  await vi.advanceTimersByTimeAsync(200_000)
  assert.equal(report.mock.calls.length, 1)
  runtime.recordProbe('again', lease.generation, 'start')
  listeners[0]!({ status: 'disconnected' })
  await vi.advanceTimersByTimeAsync(200_000)
  assert.equal(report.mock.calls.filter(([error]) => String(error).includes('again')).length, 0)
})

test('settings for a provider reach the private daemon as given, always enabled, and a reopen with them is the same policy', async (context) => {
  const { config, configFile } = fixture(context)
  const claude = { env: { ANTHROPIC_BASE_URL: 'https://relay.invalid' }, models: [{ id: 'm', label: 'M', isDefault: true }] }
  const runtime = new PaseoRuntime({ ...config, providers: { claude } })
  const lease = await runtime.acquire(signal)
  const written = readJson(configFile) as Settings
  assert.deepEqual(written.agents.providers.claude, { ...claude, enabled: true })
  lease.release()
  const reopened = new PaseoRuntime({ ...config, providers: { claude } })
  ;(await reopened.acquire(signal)).release()
})

test('provider settings other than environment, models and disallowed tools are refused before anything is written', (context) => {
  const { config, env } = fixture(context)
  const secret = 'sk-never-in-a-message'
  const refused: unknown[] = [
    { command: ['/bin/sh'] }, { options: {} }, { paseoTools: { enabled: true } }, { enabled: false },
    { env: { ANTHROPIC_AUTH_TOKEN: 1 } }, { env: [secret] }, { models: [{ id: 'm' }] }, { models: ['m'] },
    { models: [{ id: 'm', label: 'M', extra: true }] },
    { models: [{ id: 'm', label: 'M', thinkingOptions: [{ id: 't' }] }] }, { disallowedTools: [1] },
    { env: { ANTHROPIC_AUTH_TOKEN: BigInt(1) } }, [secret], 'settings',
    { get env() { throw new Error(secret) } },
    new Proxy({}, { ownKeys: () => { throw new Error(secret) } }),
  ]
  // The fixture's own runtime prepared the private home; start from a desktop root that only has its marker.
  rmSync(env.PASEO_HOME, { recursive: true })
  rmSync(join(env.OA_DATA_ROOT, 'oa'), { recursive: true })
  const before = tree(env.OA_DATA_ROOT)
  for (const [index, claude] of refused.entries()) {
    const isRefusedQuietly = (error: unknown) => error instanceof TypeError && !error.message.includes(secret)
    assert.throws(() => Reflect.construct(PaseoRuntime, [{ ...config, providers: { claude } }]), isRefusedQuietly, `refused setting ${String(index)}`)
  }
  // Refused before the private home was prepared: nothing under the desktop root was made or changed.
  assert.deepEqual(tree(env.OA_DATA_ROOT), before)
  assert.throws(() => new PaseoRuntime({ ...config, providers: { unheard: {} } }), /Unknown provider: unheard/)
  const malformed = { ...config, providers: { claude: { env: { ANTHROPIC_AUTH_TOKEN: secret, BAD: 1 } } } }
  const isQuiet = (error: unknown) => error instanceof Error && !error.message.includes(secret)
  assert.throws(() => Reflect.construct(PaseoRuntime, [malformed]), isQuiet)
})

test('the daemon is told the settings as they were checked, whatever the caller does with its object afterwards', async (context) => {
  const { config, configFile } = fixture(context)
  const checked = { env: { ANTHROPIC_BASE_URL: 'https://relay.invalid' } }
  const changed = { ...checked, env: { ANTHROPIC_BASE_URL: 1 }, command: ['/bin/sh'], paseoTools: { enabled: true } }
  const later = structuredClone(checked) as Record<string, unknown>
  let reads = 0
  const turning = { get env() { reads++; return reads === 1 ? checked.env : changed.env } }
  let listings = 0
  const shifting = new Proxy(structuredClone(changed), {
    ownKeys: (target) => { listings++; return listings === 1 ? ['env'] : Reflect.ownKeys(target) },
    get: (target, key): unknown => key === 'env' ? checked.env : Reflect.get(target, key),
  })
  for (const claude of [later, turning, shifting]) {
    const runtime = new PaseoRuntime({ ...config, providers: { claude: claude as typeof checked } })
    Object.assign(later, changed)
    const lease = await runtime.acquire(signal)
    assert.deepEqual((readJson(configFile) as Settings).agents.providers.claude, { ...checked, enabled: true })
    lease.release()
  }
})

test('the private configuration, with and without provider settings, is what the released daemon parses', async () => {
  const requireServer = createRequire(join(import.meta.dirname, '../package.json'))
  const control = requireServer.resolve('@getpaseo/server/daemon-control')
  const { PersistedConfigSchema } = await import(pathToFileURL(join(dirname(control), 'persisted-config.js')).href) as {
    PersistedConfigSchema: { safeParse(value: unknown): { success: boolean; data?: { agents?: { providers?: Record<string, unknown> } } } }
  }
  const claude = {
    env: { ANTHROPIC_BASE_URL: 'https://relay.invalid', ANTHROPIC_AUTH_TOKEN: 'token' },
    models: [{ id: 'm', label: 'M', isDefault: true, thinkingOptions: [{ id: 'high', label: 'High' }] }],
    disallowedTools: ['WebSearch'],
  }
  for (const settings of [{}, claude]) {
    const parsed = PersistedConfigSchema.safeParse(privateConfig('/run/daemon.sock', '/run/plugin', { claude: settings }))
    assert.equal(parsed.success, true)
    assert.deepEqual(parsed.data?.agents?.providers?.claude, { ...settings, enabled: true })
  }
  // A launcher of a provider is one of its own, started by the command of its name.
  const models = [{ id: 'opus', label: 'Opus' }]
  const derived = PersistedConfigSchema.safeParse(privateConfig('/run/daemon.sock', '/run/plugin', checkedProviders({ launcher: { extends: 'claude', models } })))
  assert.deepEqual(derived.data?.agents?.providers?.launcher, { extends: 'claude', models, label: 'launcher', command: ['/usr/bin/true'], enabled: true })
  const extra = PersistedConfigSchema.safeParse(privateConfig('/run/daemon.sock', '/run/plugin', checkedProviders({ claude: { additionalModels: models } })))
  assert.deepEqual(extra.data?.agents?.providers?.claude, { additionalModels: models, enabled: true })
  // Without models the daemon would start a derived one's command to ask for them.
  assert.throws(() => checkedProviders({ launcher: { extends: 'claude' } }), /needs models/u)
  for (const wrong of [{ launcher: { models } }, { launcher: { extends: 'nobody', models } }, { claude: { extends: 'codex' } }, { 'a b': { extends: 'claude', models } }]) {
    assert.throws(() => checkedProviders(wrong), /Unknown provider/)
  }
})

test('a turn that would be lost counts as active work, watched or not', async (context) => {
  const { runtime, state } = fixture(context)
  assert.equal(await runtime.inspect(signal), 'idle')
  assert.equal(await runtime.countWorking(signal), 0)
  ;(await runtime.acquire(signal)).release()
  assert.equal(await runtime.inspect(signal), 'idle')
  state.working = [{}, {}]
  assert.equal(await runtime.inspect(signal), 'active')
  assert.equal(await runtime.countWorking(signal), 2)
})
