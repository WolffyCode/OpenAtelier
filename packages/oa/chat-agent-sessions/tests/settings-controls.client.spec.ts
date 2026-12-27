import { agentSnapshot, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentMode, AgentOptionControl, BackendCalls } from '@openatelier/backend-contract'
import { afterEach, expect, it, vi } from 'vitest'
import { ControlAnswers, DraftControls, modelChoices, preferredMode, runningSettings } from '../src/client/settings/controls.ts'

const modes: AgentMode[] = [{ id: 'plan', label: 'Plan' }, { id: 'default', label: 'Ask' }]
const controls: AgentOptionControl[] = [
  { type: 'toggle', key: 'plan_mode', label: 'Plan' },
  { type: 'select', key: 'tier', label: 'Tier', choices: [{ value: 'fast', label: 'Fast' }] },
]
const query = { provider: 'codex', cwd: '/work', model: 'one', modeId: 'auto', thinkingOptionId: 'low', providerOptions: { plan_mode: true } }
const payload = { provider: 'codex', controls, options: { plan_mode: false, tier: 'fast' }, fetchedAt: 'now', requestId: 'r' }

afterEach(() => { vi.useRealTimers() })

it('uses the live snapshot, including effective effort, permission order and open-ended controls', () => {
  const agent = agentSnapshot({
    provider: 'codex', model: 'one', effectiveThinkingOptionId: 'medium', thinkingOptionId: 'low',
    availableModes: [{ id: 'auto', label: 'Auto' }], currentModeId: 'auto', controls, options: { plan_mode: true },
  })
  expect(runningSettings(agent, modes)).toMatchObject({
    model: 'one', thinkingOptionId: 'medium', modeId: 'auto', modes: agent.availableModes,
    controls: [{ key: 'plan_mode', value: true }, { key: 'tier', label: 'Tier', value: null }],
  })
  const idle = agentSnapshot({ controls: controls.slice(0, 1), runtimeInfo: { model: 'runtime', provider: 'claude', sessionId: null } })
  expect(runningSettings(idle, modes)).toMatchObject({ model: null, displayModel: 'runtime', modes, controls: [{ value: false }] })
  expect(preferredMode(modes, 'default', 'plan')).toBe('plan')
  expect(preferredMode(modes, 'default', 'gone')).toBe('default')
})

it('offers a model-less CLI default only on a ready provider and never sends a synthetic model id', () => {
  expect(modelChoices({ status: 'ready', models: [] })).toEqual([{ kind: 'cli-default', thinkingOptions: [] }])
  expect(modelChoices({ status: 'loading' })).toEqual([])
  expect(runningSettings(agentSnapshot()).model).toBeNull()
})

it('waits for a stable query, uses the returned effective values and reuses answers for five minutes', async () => {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  const draft = new DraftControls(new ControlAnswers(fake.backend.host(fake.hostId).providers))
  fake.answer('providers.controls', () => payload)
  draft.update({ ...query, model: 'skipped' })
  await vi.advanceTimersByTimeAsync(150)
  draft.update(query)
  await vi.advanceTimersByTimeAsync(199)
  draft.update({ ...query })
  expect(fake.requests('providers.controls')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(fake.requests('providers.controls').map(row => row.args)).toEqual([[query]])
  expect(draft.state.getSnapshot()).toMatchObject({ pending: false, controls: [{ value: false }, { value: 'fast' }] })
  expect(query.providerOptions).toEqual({ plan_mode: true })
  draft.update({ ...query, cwd: '/other' })
  await vi.advanceTimersByTimeAsync(200)
  draft.update(query)
  expect(draft.state.getSnapshot().pending).toBe(false)
  expect(fake.requests('providers.controls')).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(300_000)
  draft.update(query)
  await vi.advanceTimersByTimeAsync(200)
  expect(fake.requests('providers.controls')).toHaveLength(3)
  draft.dispose()
})

it('keeps same-provider controls on failure and ignores late responses after changing provider', async () => {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  const draft = new DraftControls(new ControlAnswers(fake.backend.host(fake.hostId).providers))
  fake.answer('providers.controls', () => payload)
  draft.update(query)
  await vi.advanceTimersByTimeAsync(200)
  fake.answer('providers.controls', () => ({ ...payload, error: 'catalog busy' }))
  draft.update({ ...query, model: 'other' })
  await vi.advanceTimersByTimeAsync(200)
  expect(draft.state.getSnapshot()).toMatchObject({ pending: false, error: 'catalog busy', controls: [{ value: true }, { value: 'fast' }] })
  const late = Promise.withResolvers<Awaited<ReturnType<BackendCalls['providers.controls']>>>()
  fake.answer('providers.controls', () => late.promise)
  draft.update({ ...query, model: 'late' })
  await vi.advanceTimersByTimeAsync(200)
  fake.answer('providers.controls', () => { throw new Error('provider unavailable') })
  draft.update({ provider: 'claude', cwd: '/work' })
  late.resolve(payload)
  await vi.advanceTimersByTimeAsync(200)
  expect(draft.state.getSnapshot()).toMatchObject({ controls: [], pending: false, error: 'provider unavailable' })
  draft.update(query)
  draft.dispose()
  await vi.advanceTimersByTimeAsync(200)
  expect(fake.requests('providers.controls')).toHaveLength(4)
})

it('shares cached and pending answers across drafts on the same host, not their edits', async () => {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  const answers = new ControlAnswers(fake.backend.host(fake.hostId).providers)
  const first = new DraftControls(answers)
  const second = new DraftControls(answers)
  const pending = Promise.withResolvers<typeof payload>()
  fake.answer('providers.controls', () => pending.promise)
  first.update(query)
  second.update(query)
  await vi.advanceTimersByTimeAsync(200)
  expect(fake.requests('providers.controls')).toHaveLength(1)
  pending.resolve({ ...payload, options: { plan_mode: true, tier: 'fast' } })
  await vi.advanceTimersByTimeAsync(1)
  first.update({ ...query, providerOptions: {} })
  expect(first.state.getSnapshot()).toMatchObject({ pending: true, controls: [{ value: false }, { value: 'fast' }] })
  expect(second.state.getSnapshot()).toMatchObject({ pending: false, controls: [{ value: true }, { value: 'fast' }] })
  first.update(query)
  expect(first.state.getSnapshot().pending).toBe(false)
  first.dispose()
  second.dispose()
})

it('retries failures only when requested and does not overwrite a provider correction', async () => {
  vi.useFakeTimers()
  const fake = createFakeBackend()
  const draft = new DraftControls(new ControlAnswers(fake.backend.host(fake.hostId).providers))
  fake.answer('providers.controls', () => { throw new Error('disconnected') })
  draft.update(query)
  await vi.advanceTimersByTimeAsync(200)
  draft.update(query)
  await vi.advanceTimersByTimeAsync(200)
  expect(fake.requests('providers.controls')).toHaveLength(1)
  fake.answer('providers.controls', () => payload)
  draft.retry()
  draft.retry()
  await vi.advanceTimersByTimeAsync(1)
  expect(fake.requests('providers.controls')).toHaveLength(2)
  expect(draft.state.getSnapshot()).toMatchObject({ pending: false, controls: [{ value: false }, { value: 'fast' }] })
  expect(draft.state.getSnapshot().error).toBeUndefined()
  draft.dispose()
})
