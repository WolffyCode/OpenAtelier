/** Settings are owned by the backend. A pending switch only affects the row the user just changed. */
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { MutableDaemonConfig } from '@openatelier/backend-contract'
import { expect, it, vi, type TestContext } from 'vitest'
import { DaemonConfig, valuesOf, canSaveText } from '../src/client/daemon/config.ts'

const initial: MutableDaemonConfig = {
  providers: {}, metadataGeneration: { providers: [] }, mcp: { injectIntoAgents: true }, browserTools: { enabled: false },
  autoArchiveAfterMerge: false, enableTerminalAgentHooks: false, appendSystemPrompt: '',
}

function setup(context: TestContext, config = initial) {
  const fake = createFakeBackend()
  fake.answer('config.get', () => config)
  fake.answerWatch('events.watch', () => ({ subscriptionId: 'settings' }))
  const settings = new DaemonConfig(fake.backend.host(fake.hostId))
  const close = settings.follow()
  context.onTestFinished(close)
  const notify = (value: MutableDaemonConfig) => {
    fake.watches('events.watch').at(-1)!.update({ type: 'status', payload: { status: 'daemon_config_changed', config: value } })
  }
  return { settings, fake, close, notify }
}

it('keeps the backend defaults and sends exactly one changed setting, without browser tools or terminal hooks', async (context) => {
  const { settings, fake } = setup(context)
  expect(settings.view.getSnapshot()).toEqual({ state: 'waiting' })
  await nextTurn()
  expect(valuesOf(initial)).toEqual({
    resumeOnStartup: false, resumePrompt: 'Resume working.', tools: true, orchestration: true, schedules: true,
    changeRequests: true, appendSystemPrompt: '', provider: undefined, instructions: '', idleRuntimeCleanup: true, autoArchiveAfterMerge: false,
  })
  fake.answer('config.patch', () => initial)
  await settings.toggle('resumeOnStartup', true)
  await settings.text('resumePrompt', 'continue')
  await settings.toggle('tools', false)
  await settings.toggle('orchestration', false)
  await settings.toggle('schedules', false)
  await settings.toggle('changeRequests', false)
  await settings.text('appendSystemPrompt', '')
  await settings.text('instructions', 'short')
  await settings.toggle('idleRuntimeCleanup', false)
  await settings.toggle('autoArchiveAfterMerge', true)
  expect(fake.requests('config.patch').map(item => item.args[0])).toEqual([
    { resumeOnStartup: true }, { resumePrompt: 'continue' }, { tools: { enabled: false } },
    { tools: { groups: { orchestration: false } } }, { tools: { groups: { schedules: false } } },
    { tools: { groups: { changeRequests: false } } }, { appendSystemPrompt: '' },
    { metadataGeneration: { instructions: 'short' } }, { idleRuntimeCleanup: false }, { autoArchiveAfterMerge: true },
  ])
  expect(canSaveText('resumePrompt', ' \n ')).toBe(false)
  expect(canSaveText('instructions', '')).toBe(true)
})

it('uses the server reply and keeps group choices across a tools off/on cycle', async (context) => {
  const groups = { orchestration: false, schedules: false, changeRequests: true, browser: false }
  const { settings, fake } = setup(context, { ...initial, tools: { enabled: true, groups } })
  await nextTurn()
  fake.answer('config.patch', ({ tools }) => ({ ...initial, appendSystemPrompt: 'from server', tools: { enabled: !!tools?.enabled, groups } }))
  for (const enabled of [false, true]) {
    await settings.toggle('tools', enabled)
    expect(settings.view.getSnapshot()).toMatchObject({ config: { appendSystemPrompt: 'from server', tools: { enabled, groups } } })
  }
})

it('saves distinct switches independently, rolls back a refused one, and returns the original reason', async (context) => {
  const { settings, fake } = setup(context)
  await nextTurn()
  const first = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.patch', patch => patch.resumeOnStartup ? first.promise : { ...initial, autoArchiveAfterMerge: true })
  const saving = settings.toggle('resumeOnStartup', true)
  expect(settings.pending.getSnapshot()).toEqual({ resumeOnStartup: true })
  await settings.toggle('resumeOnStartup', false)
  await settings.toggle('autoArchiveAfterMerge', true)
  expect(fake.requests('config.patch')).toHaveLength(2)
  first.reject(createBackendError({ message: 'Internal', userMessage: 'Original failure' }))
  expect(await saving).toBe('Original failure')
  expect(settings.pending.getSnapshot()).toEqual({})
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: { ...initial, autoArchiveAfterMerge: true } })
})

it('replaces only the first model in the latest list and clears every model for automatic selection', async (context) => {
  const { settings, fake, notify } = setup(context)
  await nextTurn()
  const other = { provider: 'codex', model: 'other', extra: { untouched: true } }
  notify({ ...initial, metadataGeneration: { providers: [{ provider: 'claude' }, other] } })
  await nextTurn()
  fake.answer('config.patch', () => initial)
  await settings.choose({ provider: 'codex', model: 'chosen', thinkingOptionId: 'high' })
  await settings.choose({ provider: 'claude' })
  await settings.choose(undefined)
  expect(fake.requests('config.patch').map(item => item.args[0])).toEqual([
    { metadataGeneration: { providers: [{ provider: 'codex', model: 'chosen', thinkingOptionId: 'high' }, other] } },
    { metadataGeneration: { providers: [{ provider: 'claude' }] } }, { metadataGeneration: { providers: [] } },
  ])
})

it('a later event wins over an old read; one fresh read fills the gap after reconnect; close releases both streams', async (context) => {
  const { settings, fake, close, notify } = setup(context)
  const slow = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.get', () => slow.promise)
  await nextTurn()
  expect(fake.watches('events.watch')[0]?.args).toEqual([['status.daemon_config_changed']])
  const fresh = { ...initial, resumeOnStartup: true }
  notify(fresh)
  await nextTurn()
  slow.resolve(initial)
  await nextTurn()
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: fresh })
  fake.losePaseo()
  await nextTurn()
  expect(settings.connected.getSnapshot()).toBe(false)
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: fresh })
  await settings.toggle('tools', false)
  expect(fake.requests('config.patch')).toHaveLength(0)
  fake.answer('config.get', () => initial)
  fake.restorePaseo()
  await nextTurn()
  expect(fake.requests('config.get')).toHaveLength(2)
  expect(settings.connected.getSnapshot()).toBe(true)
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: initial })
  close()
  expect(fake.watches('kernel.watch')[0]?.isOpen).toBe(false)
  expect(fake.watches('events.watch')[0]?.isOpen).toBe(false)
})

it('does not publish an incomplete status payload as a configuration and reads a typed snapshot instead', async (context) => {
  const { settings, fake } = setup(context)
  await nextTurn()
  const changed = { ...initial, idleRuntimeCleanup: false }
  fake.answer('config.get', () => changed)
  fake.watches('events.watch')[0]?.update({ type: 'status', payload: { status: 'daemon_config_changed', config: { providers: {} } } })
  await nextTurn()
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: changed })
})

it('keeps the latest confirmed snapshot when an earlier write returns late', async (context) => {
  const { settings, fake, notify } = setup(context)
  await nextTurn()
  const delayed = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.patch', () => delayed.promise)
  const saving = settings.toggle('resumeOnStartup', true)
  const fresh = { ...initial, resumeOnStartup: true, autoArchiveAfterMerge: true }
  notify(fresh)
  await nextTurn()
  delayed.resolve({ ...initial, resumeOnStartup: true })
  await saving
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: fresh })
})

it('rejects a blank resume prompt locally and leaves a failed edit with the caller without leaking credentials', async (context) => {
  const { settings, fake } = setup(context)
  await nextTurn()
  await settings.text('resumePrompt', '   ')
  expect(fake.requests('config.patch')).toHaveLength(0)
  fake.answer('config.patch', () => { throw createBackendError({ message: 'failed sk-TEST-NOT-A-KEY-123456' }) })
  expect(await settings.text('instructions', 'Keep it short')).toBe('failed ••••')
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: initial })
})

it('accepts tool updates without optional groups directly from the event', async (context) => {
  const { settings, notify, fake } = setup(context)
  await nextTurn()
  notify({ ...initial, tools: { enabled: false } })
  await nextTurn()
  expect(settings.view.getSnapshot()).toMatchObject({ config: { tools: { enabled: false } } })
  expect(fake.requests('config.get')).toHaveLength(1)
})

it('reopens failed subscriptions once while the page is alive and never after close', async (context) => {
  vi.useFakeTimers()
  context.onTestFinished(() => { vi.useRealTimers() })
  const { fake, settings, close } = setup(context)
  await vi.advanceTimersByTimeAsync(0)
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(1)
  expect(settings.connected.getSnapshot()).toBe(false)
  fake.answer('config.get', () => ({ ...initial, appendSystemPrompt: 'restored' }))
  await vi.advanceTimersByTimeAsync(2_000)
  expect(settings.view.getSnapshot()).toMatchObject({ config: { appendSystemPrompt: 'restored' } })
  expect(fake.requests('config.get')).toHaveLength(2)
  fake.loseBackend()
  await vi.advanceTimersByTimeAsync(1)
  close()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(fake.watches('kernel.watch')).toHaveLength(2)
})

it('returns a refusal instead of reporting success on a disconnected text save', async (context) => {
  const { fake, settings } = setup(context)
  await nextTurn()
  fake.losePaseo()
  await nextTurn()
  expect(await settings.text('appendSystemPrompt', 'a long draft')).toBeTruthy()
})

it('reports a disconnected model selection even though the last configuration is still visible', async (context) => {
  const { fake, settings } = setup(context)
  await nextTurn()
  fake.losePaseo()
  await nextTurn()
  expect(await settings.choose({ provider: 'claude' })).toBeTruthy()
})

it('retries a failed initial read after two seconds without waiting for a reconnect', async (context) => {
  vi.useFakeTimers()
  context.onTestFinished(() => { vi.useRealTimers() })
  const { fake, settings } = setup(context)
  fake.answer('config.get', () => { throw new Error('read failed') })
  await vi.advanceTimersByTimeAsync(1_999)
  expect(fake.requests('config.get')).toHaveLength(1)
  expect(settings.view.getSnapshot().state).toBe('waiting')
  expect(settings.error.getSnapshot()).toBe('read failed')
  fake.answer('config.get', () => initial)
  await vi.advanceTimersByTimeAsync(1)
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: initial })
  expect(settings.connected.getSnapshot()).toBe(true)
  expect(settings.error.getSnapshot()).toBeUndefined()
})

it('reconciles a disconnected in-flight save with a fresh server snapshot', async (context) => {
  const { fake, settings } = setup(context)
  await nextTurn()
  fake.answer('config.patch', () => new Promise<never>(() => {}))
  const saving = settings.toggle('tools', false)
  fake.losePaseo()
  expect(await saving).toBe('Connection lost')
  fake.answer('config.get', () => ({ ...initial, tools: { enabled: false } }))
  fake.restorePaseo()
  await nextTurn()
  expect(settings.pending.getSnapshot()).toEqual({})
  expect(settings.view.getSnapshot()).toMatchObject({ config: { tools: { enabled: false } } })
})

it('retains the last view while offline and refreshes when the kernel returns', async (context) => {
  vi.useFakeTimers()
  context.onTestFinished(() => { vi.useRealTimers() })
  const { fake, settings } = setup(context)
  await vi.advanceTimersByTimeAsync(1)
  fake.goOffline({ state: 'offline', reason: 'failed', logTail: [] })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(settings.connected.getSnapshot()).toBe(false)
  expect(settings.view.getSnapshot()).toEqual({ state: 'ready', config: initial })
  fake.answer('config.get', () => ({ ...initial, appendSystemPrompt: 'new' }))
  fake.restorePaseo()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(settings.view.getSnapshot()).toMatchObject({ config: { appendSystemPrompt: 'new' } })
  expect(settings.connected.getSnapshot()).toBe(true)
  expect(settings.error.getSnapshot()).toBeUndefined()
})

it('rolls a refused switch back to the latest external change', async (context) => {
  const { fake, settings, notify } = setup(context)
  await nextTurn()
  const slow = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.patch', () => slow.promise)
  const saving = settings.toggle('tools', false)
  notify({ ...initial, appendSystemPrompt: 'edited elsewhere' })
  await nextTurn()
  slow.reject(createBackendError({ message: 'no' }))
  expect(await saving).toBe('no')
  expect(settings.pending.getSnapshot()).toEqual({})
  expect(settings.view.getSnapshot()).toMatchObject({ config: { appendSystemPrompt: 'edited elsewhere' } })
})
