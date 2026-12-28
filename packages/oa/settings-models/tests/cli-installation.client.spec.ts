/** The installation page model, with no daemon, CLI or network. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createBackendError, createFakeBackend, type SnapshotOf } from '@openatelier/backend-client/testing'
import type { BackendCalls } from '@openatelier/backend-contract'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { CliInstallation, updateAction } from '../src/client/cli-installation.ts'
import { PROVIDER_UPDATE_OUTPUT_LIMIT } from '../src/client/update-progress.ts'
import type { CliKind } from '../src/types.ts'

const provider = 'claude'
const response = { provider, requestId: 'one', error: null } as const
const installed = { canUpdate: true, inspection: { status: 'installed', version: 'version as reported' } } as const
const running = { id: 'first', status: 'running', startedAt: 'start' } as const
const failed = { ...running, status: 'failed', finishedAt: 'end', message: 'failed' } as const
const succeeded = { ...running, status: 'succeeded', finishedAt: 'end' } as const
const key = ['sk', 'TEST-NOT-A-KEY-123456'].join('-')
const message = `before ${key} after`
const hidden = 'before •••• after'
const manual = 'https://example.invalid/update'
type Snapshot = SnapshotOf<'providers.watchUpdate'>
type Update = NonNullable<Snapshot['update']>
type Answer<Name extends keyof BackendCalls> = Awaited<ReturnType<BackendCalls[Name]>>

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const settle = () => vi.advanceTimersByTimeAsync(0)

function setup(cli: CliKind = provider, available = true) {
  const fake = createFakeBackend()
  const enabled = createSnapshotStore(available)
  const updated = vi.fn()
  const model = new CliInstallation(cli, fake.backend.host(fake.hostId).providers, enabled, updated)
  onTestFinished(() => { model.dispose() })
  const view = () => model.view.getSnapshot()
  const snapshot = (update: Update | null = null): Snapshot => ({ ...response, provider: cli, subscriptionId: 's', update })
  fake.answerWatch('providers.watchUpdate', () => snapshot())
  fake.answer('providers.installation', () => ({ ...response, provider: cli, installation: installed }))
  fake.answer('providers.checkUpdate', () => ({ ...response, provider: cli, updateCheck: null }))
  const open = async () => { model.start(); await settle() }
  const watch = () => fake.watches('providers.watchUpdate').at(-1)!
  const progress = (operation: Update['operation'], ...output: Update['output']) => {
    watch().update({ type: 'provider.installation.update.progress', payload: { provider: cli, operation, output } })
  }
  return { model, fake, view, enabled, updated, snapshot, open, watch, progress }
}

it('refuses nonofficial command providers before opening a watch or issuing any request', () => {
  const fake = createFakeBackend()
  const providers = fake.backend.host(fake.hostId).providers
  expect(() => {
    // @ts-expect-error An untyped caller must be refused too.
    new CliInstallation('claude-xxx', providers, createSnapshotStore(true), vi.fn())
  }).toThrow()
  expect(fake.watches('providers.watchUpdate')).toEqual([])
  for (const name of ['providers.installation', 'providers.checkUpdate', 'providers.update', 'providers.diagnose'] as const) {
    expect(fake.requests(name)).toEqual([])
  }
})

it('waiting: shows the opaque version before the check returns and sends refresh only on explicit request', async () => {
  const { model, fake, view, open } = setup('codex')
  const pending = Promise.withResolvers<Answer<'providers.checkUpdate'>>()
  fake.answer('providers.checkUpdate', () => pending.promise)
  expect(fake.watches('providers.watchUpdate')).toEqual([])
  await open()
  expect(view()).toMatchObject({ version: installed.inspection.version, check: { state: 'waiting' } })
  expect(updateAction(view())).toBe('none')
  expect(fake.watches('providers.watchUpdate').map(item => item.args)).toEqual([['codex']])
  pending.resolve({ ...response, provider: 'codex', updateCheck: null })
  await settle()
  await model.refresh()
  for (const name of ['providers.installation', 'providers.checkUpdate'] as const) {
    expect(fake.requests(name).map(item => item.args)).toEqual([['codex'], ['codex', { refresh: true }]])
  }
  expect(fake.requests('providers.diagnose')).toEqual([])
  expect(fake.requests('providers.update')).toEqual([])
})

it('current: offers no update even if the provider can update itself', async () => {
  const { model, fake, view, open } = setup()
  fake.answer('providers.checkUpdate', () => ({ ...response, updateCheck: { status: 'current' } }))
  await open()
  expect(view().check.state).toBe('current')
  expect(updateAction(view())).toBe('none')
  await model.update()
  expect(fake.requests('providers.update')).toEqual([])
})

it('available: deduplicates without sorting or parsing and accepts an absent installed or target version', async () => {
  const { model, fake, view, open } = setup()
  fake.answer('providers.checkUpdate', () => ({ ...response, updateCheck: { status: 'available', versions: ['v2', 'v1', 'v2'], message } }))
  await open()
  expect(view().check).toEqual({ state: 'available', versions: ['v2', 'v1'], message: hidden })
  expect(updateAction(view())).toBe('update')
  fake.answer('providers.installation', () => ({ ...response, installation: { inspection: { status: 'installed' }, updateUrl: manual } }))
  fake.answer('providers.checkUpdate', () => ({ ...response, updateCheck: { status: 'available' } }))
  await model.refresh()
  expect(view().version).toBeUndefined()
  expect(view().check).toEqual({ state: 'available', versions: [] })
  expect(view().updateUrl).toBe(manual)
  expect(updateAction(view())).toBe('manual')
  await model.update()
  expect(fake.requests('providers.update')).toEqual([])
})

it.each([null, { status: 'unknown', message: 'not conclusive' } as const])('unknown or absent update result %j still allows an update', async (updateCheck) => {
  const { fake, view, open } = setup()
  fake.answer('providers.checkUpdate', () => ({ ...response, updateCheck }))
  await open()
  expect(view().check).toEqual({ state: 'none' })
  expect(updateAction(view())).toBe('update')
})

it.each(['thrown', 'response', 'status'])('failed check (%s): keeps the version, redacts the explanation and offers update', async (kind) => {
  const { fake, view, open } = setup()
  fake.answer('providers.checkUpdate', () => {
    if (kind === 'thrown') throw createBackendError({ message })
    if (kind === 'response') return { ...response, error: message, updateCheck: null }
    return { ...response, updateCheck: { status: 'error', message } }
  })
  await open()
  expect(view()).toMatchObject({ version: installed.inspection.version, check: { state: 'failed', message: hidden } })
  expect(updateAction(view())).toBe('update')
})

it.each(['thrown', 'response', 'status'])('failed inspection (%s): no update lookup or action', async (kind) => {
  const { fake, view, open } = setup()
  fake.answer('providers.installation', () => {
    if (kind === 'thrown') throw createBackendError({ message })
    if (kind === 'response') return { ...response, error: message, installation: installed }
    return { ...response, installation: { inspection: { status: 'error', message } } }
  })
  await open()
  expect(view().versionProblem).toBe(hidden)
  expect(updateAction(view())).toBe('none')
  expect(fake.requests('providers.checkUpdate')).toEqual([])
})

it('running: waits for completion before inspecting files, and notifies only for a run witnessed on this page', async () => {
  const { fake, snapshot, view, open, progress, updated, watch } = setup()
  fake.answerWatch('providers.watchUpdate', () => snapshot({ operation: running, output: [] }))
  await open()
  expect(view().update.state).toBe('running')
  expect(updateAction(view())).toBe('updating')
  expect(fake.requests('providers.installation')).toEqual([])
  progress(succeeded)
  await settle()
  expect(fake.requests('providers.installation')).toHaveLength(1)
  expect(updated).toHaveBeenCalledOnce()
  watch().snapshot(snapshot({ operation: succeeded, output: [] }))
  await settle()
  expect(updated).toHaveBeenCalledOnce()
})

it('failed update: joins mixed streams before hiding a split key and keeps the report until its own clear', async () => {
  const { view, open, watch, progress } = setup()
  await open()
  progress(running, { type: 'stdout', text: `first\r\n${key.slice(0, 8)}` })
  progress({ ...failed, message }, { type: 'stderr', text: `${key.slice(8)}\n` }, { type: 'message', text: 'last  ' })
  await settle()
  expect(view().update).toEqual({ state: 'failed', message: hidden, output: 'first\r\n••••\nlast  ', isCut: false })
  expect(updateAction(view())).toBe('retry')
  for (const operationId of ['other', running.id]) {
    watch().update({ type: 'provider.installation.update.cleared', payload: { provider, operationId } })
    await settle()
    expect(view().update.state).toBe(operationId === running.id ? 'idle' : 'failed')
  }
})

it('not installed: offers the supplied installation link but no update, and still diagnoses on demand', async () => {
  const { model, fake, view, open } = setup()
  fake.answer('providers.installation', () => ({ ...response, installation: { installUrl: manual, inspection: { status: 'not_installed' } } }))
  fake.answer('providers.diagnose', () => ({ provider, requestId: 'd', diagnostic: 'missing' }))
  await open()
  expect(view().installUrl).toBe(manual)
  expect(updateAction(view())).toBe('none')
  expect(fake.requests('providers.checkUpdate')).toEqual([])
  await model.diagnose()
  expect(view().diagnosis).toMatchObject({ text: 'missing' })
})

it('drops 4K at a cut with no nearby newline, and starts a different operation with empty output', async () => {
  const { view, open, progress } = setup()
  const output = 'head' + 'a'.repeat(70 * 1024) + 'tail\n'
  await open()
  progress(running, { type: 'stdout', text: 'discard' })
  progress(failed, { type: 'stderr', text: output })
  await settle()
  expect(PROVIDER_UPDATE_OUTPUT_LIMIT).toBe(64 * 1024)
  expect(view().update).toMatchObject({ output: output.slice(-PROVIDER_UPDATE_OUTPUT_LIMIT + 4 * 1024), isCut: true })
  progress({ ...failed, id: 'second' }, { type: 'stdout', text: 'a\r\nb\t' }, { type: 'message', text: '  c' })
  await settle()
  expect(view().update).toMatchObject({ output: 'a\r\nb\t  c', isCut: false })
})

it('keeps terminal progress when the start reply arrives later, including the output and cut marker', async () => {
  const { fake, model, view, progress, open } = setup()
  const reply = Promise.withResolvers<Answer<'providers.update'>>()
  fake.answer('providers.update', () => reply.promise)
  await open()
  const pending = model.update()
  expect(view().update.state).toBe('starting')
  await model.update()
  expect(fake.requests('providers.update')).toHaveLength(1)
  progress(running, { type: 'stdout', text: 'one' })
  progress(failed, { type: 'stderr', text: 'two' })
  await settle()
  const settled = view().update
  expect(settled).toMatchObject({ state: 'failed', output: 'onetwo' })
  reply.resolve({ ...response, update: { operation: running, output: [] } })
  await pending
  expect(view().update).toBe(settled)
})

it('treats a start response as a receipt, not evidence that the update succeeded', async () => {
  const { fake, model, view, open, progress, updated } = setup()
  fake.answer('providers.update', () => ({ ...response, update: { operation: succeeded, output: [] } }))
  await open()
  await model.update()
  expect(updated).not.toHaveBeenCalled()
  expect(updateAction(view())).toBe('updating')
  progress(running)
  await settle()
  expect(view().update.state).toBe('running')
  progress(succeeded)
  await settle()
  expect(updated).toHaveBeenCalledOnce()
  expect(fake.requests('providers.installation').map(request => request.args)).toEqual([[provider], [provider]])
})

it.each(['thrown', 'response'])('a refused start (%s) is redacted and never retries itself', async (kind) => {
  const { fake, model, view, open } = setup()
  fake.answer('providers.update', () => {
    if (kind === 'thrown') throw createBackendError({ message })
    return { ...response, error: message, update: null }
  })
  await open()
  await model.update()
  expect(view().update).toEqual({ state: 'failed', output: '', message: hidden, isCut: false })
  expect(fake.requests('providers.update')).toHaveLength(1)
  expect(fake.requests('providers.diagnose')).toEqual([])
})

it('reopens with a previous failure or success without running another update or announcing an old success', async () => {
  const { fake, model, view, open, snapshot, updated, watch } = setup()
  fake.answerWatch('providers.watchUpdate', () => snapshot({ operation: failed, output: [{ type: 'message', text: ` q8Zt41LmP0\r\n${message}` }], truncated: true }))
  await open()
  expect(view().update).toMatchObject({ state: 'failed', output: hidden, isCut: true })
  model.dispose()
  expect(watch().isOpen).toBe(false)
  fake.answerWatch('providers.watchUpdate', () => snapshot({ operation: succeeded, output: [] }))
  await open()
  expect(view().update.state).toBe('idle')
  expect(updated).not.toHaveBeenCalled()
  expect(fake.requests('providers.update')).toEqual([])
})

it('diagnoses once at a time, retaining only the masked text and keeping the email inside the report', async () => {
  const { fake, model, view, open } = setup()
  const report = `user@example.invalid\n${message}\r\n`
  const safe = `user@example.invalid\n${hidden}\r\n`
  const pending = Promise.withResolvers<Answer<'providers.diagnose'>>()
  using log = vi.spyOn(console, 'log')
  using warn = vi.spyOn(console, 'warn')
  using error = vi.spyOn(console, 'error')
  await open()
  fake.answer('providers.diagnose', () => ({ provider, requestId: 'd', diagnostic: report }))
  await model.diagnose()
  expect(view().diagnosis).toEqual({ state: 'open', isRunning: false, text: safe })
  fake.answer('providers.diagnose', () => pending.promise)
  const second = model.diagnose()
  await model.diagnose()
  expect(view().diagnosis).toEqual({ state: 'open', isRunning: true, text: safe })
  expect(fake.requests('providers.diagnose')).toHaveLength(2)
  pending.reject(createBackendError({ message }))
  await second
  expect(view().diagnosis).toEqual({ state: 'open', isRunning: false, text: hidden })
  model.closeDiagnosis()
  expect(view().diagnosis).toEqual({ state: 'closed' })
  expect(JSON.stringify(view())).not.toContain('user@example.invalid')
  expect(log).not.toHaveBeenCalled()
  expect(warn).not.toHaveBeenCalled()
  expect(error).not.toHaveBeenCalled()
})

it.each(['report', 'page'])('discards a diagnosis that arrives after closing the %s', async (what) => {
  const { fake, model, view, open, watch } = setup()
  const pending = Promise.withResolvers<Answer<'providers.diagnose'>>()
  fake.answer('providers.diagnose', () => pending.promise)
  await open()
  const reading = model.diagnose()
  if (what === 'report') model.closeDiagnosis()
  else {
    model.dispose()
    expect(watch().isOpen).toBe(false)
    await open()
  }
  pending.reject(createBackendError({ message: `user@example.invalid ${key}` }))
  await reading
  expect(view().diagnosis).toEqual({ state: 'closed' })
  expect(JSON.stringify(view())).not.toContain('user@example.invalid')
})

it('stays silent when disabled, keeps the previous answers offline and resubscribes before probing after reconnection', async () => {
  const { model, fake, enabled, view, open, watch } = setup(provider, false)
  await open()
  await model.diagnose()
  await model.refresh()
  expect(fake.watches('providers.watchUpdate')).toEqual([])
  expect(fake.requests('providers.installation')).toEqual([])
  enabled.set(true)
  await settle()
  expect(view().enabled).toBe(true)
  const before = view()
  fake.losePaseo()
  enabled.set(false)
  expect(watch().isOpen).toBe(false)
  expect(view()).toEqual({ ...before, enabled: false })
  await model.update()
  await model.diagnose()
  await model.refresh()
  fake.restorePaseo()
  expect(fake.requests('providers.diagnose')).toEqual([])
  expect(fake.requests('providers.update')).toEqual([])
  expect(fake.requests('providers.installation')).toHaveLength(1)
  enabled.set(true)
  await settle()
  expect(view().enabled).toBe(true)
  expect(fake.watches('providers.watchUpdate')).toHaveLength(2)
  expect(fake.requests('providers.installation')).toHaveLength(2)
})

it('ignores a version that arrives after an update began and reloads once after a missed completion', async () => {
  const { fake, enabled, view, updated, progress, open, snapshot } = setup()
  const reading = Promise.withResolvers<Answer<'providers.installation'>>()
  fake.answer('providers.installation', () => reading.promise)
  await open()
  progress(running)
  await settle()
  reading.resolve({ ...response, installation: installed })
  await settle()
  expect(view().version).toBeUndefined()
  expect(fake.requests('providers.checkUpdate')).toEqual([])
  enabled.set(false)
  fake.answerWatch('providers.watchUpdate', () => snapshot({ operation: succeeded, output: [] }))
  enabled.set(true)
  await settle()
  expect(view().version).toBe(installed.inspection.version)
  expect(fake.requests('providers.checkUpdate')).toHaveLength(1)
  expect(updated).toHaveBeenCalledOnce()
})

it('keeps a closed diagnostic discarded without launching a second command while the first is still running', async () => {
  const { fake, model, view, open } = setup()
  const pending = Promise.withResolvers<Answer<'providers.diagnose'>>()
  fake.answer('providers.diagnose', () => pending.promise)
  await open()
  const first = model.diagnose()
  model.closeDiagnosis()
  const another = model.diagnose()
  pending.resolve({ provider, requestId: 'd', diagnostic: 'user@example.invalid' })
  await Promise.all([first, another])
  expect(fake.requests('providers.diagnose')).toHaveLength(1)
  expect(view().diagnosis).toEqual({ state: 'closed' })
})

it('keeps the running receipt and later appends progress for the same id, without taking unrelated clear events', async () => {
  const { fake, model, view, open, progress, watch } = setup()
  fake.answer('providers.update', () => ({ ...response, update: { operation: running, output: [{ type: 'stdout', text: 'first ' }] } }))
  await open()
  await model.update()
  expect(view().update.state).toBe('running')
  watch().update({ type: 'provider.installation.update.cleared', payload: { provider, operationId: 'older' } })
  progress(failed, { type: 'stderr', text: 'second' })
  await settle()
  expect(view().update).toMatchObject({ state: 'failed', output: 'first second' })
})

it('ignores a stale lookup after closing and maps an unsupported provider to no actions', async () => {
  const { model, fake, view, open } = setup()
  const pending = Promise.withResolvers<Answer<'providers.checkUpdate'>>()
  fake.answer('providers.checkUpdate', () => pending.promise)
  await open()
  model.dispose()
  fake.answer('providers.installation', () => ({ ...response, installation: null }))
  await open()
  pending.resolve({ ...response, updateCheck: { status: 'available', versions: ['old'] } })
  await settle()
  expect(view().version).toBeUndefined()
  expect(view().check.state).toBe('none')
  expect(updateAction(view())).toBe('none')
})

it('strips colors and hides a key split between three progress events before publishing the report', async () => {
  const { progress, open, view } = setup()
  await open()
  progress(running, { type: 'stdout', text: `a ${key.slice(0, 2)}` })
  progress(running, { type: 'stderr', text: `\u001b[31m${key.slice(2, 12)}` })
  progress(failed, { type: 'stdout', text: `${key.slice(12)}\u001b[0m b and token: \u001b[33mq8Zt41LmP0\u001b[0m` })
  await settle()
  expect(view().update).toMatchObject({ output: 'a •••• b and token: ••••', isCut: false })
})

it.each(['within a chunk', 'between chunks'])('discards a credential tail cut %s and nothing from the next line', async (where) => {
  const { progress, open, view } = setup()
  const rest = 'line of output\n'.repeat(5_000).slice(-(PROVIDER_UPDATE_OUTPUT_LIMIT - 25))
  await open()
  if (where === 'within a chunk') {
    progress(failed, { type: 'stderr', text: `first line\n${key} extra\n${rest}` })
  } else {
    progress(running, { type: 'stdout', text: 'first line\n' + key.slice(0, 8) })
    progress(running, { type: 'stderr', text: key.slice(8) + '\n' })
    progress(failed, { type: 'message', text: rest })
  }
  await settle()
  expect(view().update).toMatchObject({ isCut: true, output: rest })
})

const lost = () => createBackendError({ message: 'Connection lost', code: 'DAEMON_CONNECTION_LOST', outcome: 'unknown' })

it('preserves the version when the subscription breaks before the offline signal, and cancels its retry', async () => {
  const { enabled, fake, view, open, watch } = setup()
  await open()
  const before = view()
  watch().fail(lost())
  await settle()
  enabled.set(false)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(view()).toEqual({ ...before, enabled: false })
  expect(fake.watches('providers.watchUpdate')).toHaveLength(1)
  enabled.set(true)
  await settle()
  expect(view()).toEqual(before)
})

it.each(['installation', 'checkUpdate'] as const)('keeps the last answer if %s loses its connection during a refresh', async (call) => {
  const { model, fake, open, view, enabled } = setup()
  fake.answer('providers.checkUpdate', () => ({ ...response, updateCheck: { status: 'available', versions: ['v2'] } }))
  await open()
  const before = view()
  fake.answer(`providers.${call}`, () => new Promise<never>(() => {}))
  const refresh = model.refresh()
  await settle()
  fake.losePaseo()
  await refresh
  enabled.set(false)
  expect(view()).toEqual({ ...before, enabled: false })
})

it('keeps the previous check when the offline signal invalidates the outstanding read first', async () => {
  const { model, fake, open, view, enabled } = setup()
  await open()
  const before = view()
  fake.answer('providers.installation', () => new Promise<never>(() => {}))
  const refresh = model.refresh()
  enabled.set(false)
  fake.losePaseo()
  await refresh
  expect(view()).toEqual({ ...before, enabled: false })
})

it('resubscribes after two seconds and checks the version without repeating an update or diagnosis', async () => {
  const { fake, open, view, watch } = setup()
  await open()
  watch().fail(createBackendError({ message: 'too far behind' }))
  await vi.advanceTimersByTimeAsync(1_999)
  expect(view().enabled).toBe(false)
  expect(fake.watches('providers.watchUpdate')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(view().enabled).toBe(true)
  expect(fake.watches('providers.watchUpdate')).toHaveLength(2)
  expect(fake.requests('providers.installation')).toHaveLength(2)
  expect(fake.requests('providers.update')).toEqual([])
  expect(fake.requests('providers.diagnose')).toEqual([])
})

it('does not keep retrying a broken subscription after three retries or disposal', async () => {
  const { model, fake, open, watch } = setup()
  await open()
  for (let attempt = 0; attempt < 4; attempt++) {
    watch().fail(lost())
    await vi.advanceTimersByTimeAsync(2_000)
  }
  await vi.advanceTimersByTimeAsync(30_000)
  expect(fake.watches('providers.watchUpdate')).toHaveLength(4)
  model.dispose()
  await open()
  watch().fail(lost())
  await settle()
  model.dispose()
  await vi.advanceTimersByTimeAsync(2_000)
  expect(fake.watches('providers.watchUpdate')).toHaveLength(5)
})

it('resolves a lost start reply from a new snapshot without issuing a second update', async () => {
  const { fake, model, view, snapshot, open, watch } = setup()
  await open()
  const first = watch()
  fake.answer('providers.update', () => { throw lost() })
  fake.answerWatch('providers.watchUpdate', () => snapshot({ operation: running, output: [] }))
  await model.update()
  expect(updateAction(view())).toBe('updating')
  expect(first.isOpen).toBe(false)
  await vi.advanceTimersByTimeAsync(2_000)
  expect(view().update.state).toBe('running')
  expect(fake.watches('providers.watchUpdate')).toHaveLength(2)
  expect(fake.requests('providers.update')).toHaveLength(1)
  expect(fake.requests('providers.installation')).toHaveLength(1)
})

it.each([true, false])('restores the previous diagnostic or closes an empty report on disconnection (prior: %s)', async (prior) => {
  const { fake, model, view, enabled, open } = setup()
  await open()
  if (prior) {
    fake.answer('providers.diagnose', () => ({ ...response, diagnostic: 'previous' }))
    await model.diagnose()
  }
  const before = view().diagnosis
  fake.answer('providers.diagnose', () => new Promise<never>(() => {}))
  const reading = model.diagnose()
  fake.losePaseo()
  await reading
  enabled.set(false)
  expect(view().diagnosis).toEqual(before)
})
