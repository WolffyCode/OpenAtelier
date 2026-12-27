import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { agentSnapshot, createFakeBackend } from '@openatelier/backend-client/testing'
import type { AgentProviderNotice, AgentSnapshotPayload } from '@openatelier/backend-contract'
import { expect, it, onTestFinished } from 'vitest'
import { LiveSettings, planChange } from '../src/client/settings/live.ts'

const id = 'conversation'
const guard = { expectedProvider: 'codex' }
const warning = { type: 'warning', message: 'Already running; this applies on the next turn.' } as const
const agent = agentSnapshot({
  id, provider: 'codex', model: 'a', currentModeId: 'auto', effectiveThinkingOptionId: 'low',
  controls: [{ type: 'toggle', key: 'plan_mode', label: 'Plan' }],
})
function setup() {
  const fake = createFakeBackend()
  const agents = createSnapshotStore<ReadonlyMap<string, AgentSnapshotPayload>>(new Map([[id, agent]]))
  const phase = createSnapshotStore<'loading' | 'ready' | 'stale'>('ready')
  const live = new LiveSettings({ agents, phase }, fake.backend.host(fake.hostId).settings)
  onTestFinished(() => { live.dispose() })
  return { live, fake, agents, phase }
}

it('projects all ten picks immediately, dispatches only the first and last, and releases the overlay on sync', async () => {
  const { live, fake, agents } = setup()
  const first = Promise.withResolvers<undefined>()
  fake.answer('settings.model', () => first.promise)
  const writes = Array.from({ length: 10 }, (_, i) => {
    const modelId = String(i % 4)
    const write = live.change(id, { kind: 'model', modelId })
    expect(live.read(id)).toMatchObject({ model: modelId, thinkingOptionId: 'low' })
    return write
  })
  expect(fake.requests('settings.model')).toHaveLength(1)
  first.resolve(undefined)
  expect(await Promise.all(writes)).toEqual(['applied', ...Array<string>(8).fill('superseded'), 'applied'])
  expect(fake.requests('settings.model').map(call => call.args)).toEqual([[id, '0', guard], [id, '1', guard]])
  expect(live.read(id)?.model).toBe('1')
  agents.set(new Map([[id, { ...agent, model: '1', effectiveThinkingOptionId: 'medium' }]]))
  expect(live.read(id)?.thinkingOptionId).toBe('medium')
  agents.set(new Map([[id, agent]]))
  expect(live.read(id)?.model).toBe('a')
})

it('sends remembered effort with its model, and uses provider guards for every setting without sending a message', async () => {
  const { live, fake } = setup()
  fake.answer('settings.apply', () => null)
  fake.answer('settings.thinking', () => null)
  fake.answer('settings.options', () => null)
  fake.answer('settings.mode', () => null)
  await live.change(id, { kind: 'model', modelId: 'astra', thinkingOptionId: 'medium' })
  expect(live.read(id)).toMatchObject({ model: 'astra', thinkingOptionId: 'medium' })
  await live.change(id, { kind: 'thinking', thinkingOptionId: null })
  await live.change(id, planChange('codex'))
  expect(live.read(id)).toMatchObject({ modeId: 'auto', controls: [{ value: true }] })
  await live.change(id, { kind: 'mode', modeId: 'full-access' })
  expect(fake.requests('settings.apply')[0]?.args).toEqual([id, { modelId: 'astra', thinkingOptionId: 'medium' }, guard])
  expect(fake.requests('settings.thinking')[0]?.args).toEqual([id, null, guard])
  expect(fake.requests('settings.options')[0]?.args).toEqual([id, { plan_mode: true }, guard])
  expect(fake.requests('settings.mode')[0]?.args).toEqual([id, 'full-access', guard])
  expect(fake.requests('chat.send')).toHaveLength(0)
  expect(planChange('claude')).toEqual({ kind: 'mode', modeId: 'plan' })
})

it('rolls back an entire rejected profile and forwards the exact error without retrying', async () => {
  const { live, fake } = setup()
  fake.answer('settings.apply', () => { throw new Error('Model not available') })
  const config = { modelId: 'b', thinkingOptionId: 'medium', modeId: 'full-access', options: { plan_mode: true } }
  const request = live.change(id, { kind: 'apply', config })
  expect(live.read(id)).toMatchObject({ model: 'b', thinkingOptionId: 'medium', modeId: 'full-access', controls: [{ value: true }] })
  await expect(request).rejects.toThrow('Model not available')
  expect(live.read(id)).toMatchObject({ model: 'a', thinkingOptionId: 'low', modeId: 'auto', controls: [{ value: false }] })
  expect(fake.requests('settings.apply')).toHaveLength(1)
  fake.answer('settings.mode', () => warning)
  await live.change(id, { kind: 'mode', modeId: 'auto-review' })
  expect(live.notices.getSnapshot().get(id)).toEqual(warning)
  live.dismiss(id)
  expect(live.notices.getSnapshot().has(id)).toBe(false)
})

it('discards outstanding changes and late notices if the provider changes', async () => {
  const { live, fake, agents } = setup()
  const pending = Promise.withResolvers<AgentProviderNotice>()
  fake.answer('settings.mode', () => pending.promise)
  const first = live.change(id, { kind: 'mode', modeId: 'full-access' })
  const queued = live.change(id, { kind: 'model', modelId: 'b' })
  agents.set(new Map([[id, { ...agent, provider: 'claude', currentModeId: 'default' }]]))
  expect(live.read(id)).toMatchObject({ model: 'a', modeId: 'default' })
  pending.resolve(warning)
  expect(await Promise.all([first, queued])).toEqual(['superseded', 'superseded'])
  expect(fake.requests('settings.model')).toHaveLength(0)
  expect(live.notices.getSnapshot().has(id)).toBe(false)
})

it('clears notices on another change or turn and keeps the menu readable while disconnected', async () => {
  const { live, fake, agents, phase } = setup()
  fake.answer('settings.mode', () => warning)
  await live.change(id, { kind: 'mode', modeId: 'full-access' })
  const next = live.change(id, { kind: 'mode', modeId: 'auto-review' })
  expect(live.notices.getSnapshot().has(id)).toBe(false)
  await next
  expect(live.notices.getSnapshot().get(id)).toEqual(warning)
  agents.set(new Map([[id, { ...agent, activeTurn: { turnId: 'next', startedAt: null } }]]))
  expect(live.notices.getSnapshot().has(id)).toBe(false)
  phase.set('stale')
  expect(live.read(id)).toMatchObject({ canEdit: false, model: 'a' })
  expect(await live.change(id, { kind: 'mode', modeId: 'auto' })).toBe('superseded')
  expect(fake.requests('settings.mode')).toHaveLength(2)
})

it('never revives an earlier model when a later profile is acknowledged first by the snapshot', async () => {
  const { live, fake, agents } = setup()
  fake.answer('settings.model', () => {})
  fake.answer('settings.apply', () => null)
  await live.change(id, { kind: 'model', modelId: 'first' })
  await live.change(id, { kind: 'apply', config: { modelId: 'second', modeId: 'auto-review' } })
  agents.set(new Map([[id, { ...agent, model: 'second', currentModeId: 'auto-review' }]]))
  expect(live.read(id)?.model).toBe('second')
})

it('does not authorize a follow-up after a queued plan was replaced or disconnected', async () => {
  const { live, fake, phase } = setup()
  const hold = Promise.withResolvers<undefined>()
  fake.answer('settings.model', () => hold.promise)
  const model = live.change(id, { kind: 'model', modelId: 'b' })
  const plan = live.change(id, planChange('codex'))
  const cancel = live.change(id, { kind: 'option', key: 'plan_mode', value: false })
  expect(await plan).toBe('superseded')
  phase.set('stale')
  hold.resolve(undefined)
  expect(await Promise.all([cancel, model])).toEqual(['superseded', 'superseded'])
  expect(fake.requests('settings.options')).toHaveLength(0)
})

it('keeps snapshot identity across unrelated updates and never claims a lost request was applied', async () => {
  const { live, agents, fake } = setup()
  const before = live.read(id)
  agents.set(new Map([[id, { ...agent, title: 'changed' }]]))
  expect(live.read(id)).toBe(before)
  const pending = Promise.withResolvers<null>()
  fake.answer('settings.options', () => pending.promise)
  const plan = live.change(id, planChange('codex'))
  expect(live.read(id)).not.toBe(before)
  fake.losePaseo()
  expect(await plan).toBe('superseded')
  expect(live.read(id)).toMatchObject({ controls: [{ value: false }] })
})

it('drops the effort of a skipped model without submitting a reset for the final model', async () => {
  const { live, fake } = setup()
  const hold = Promise.withResolvers<null>()
  fake.answer('settings.mode', () => hold.promise)
  fake.answer('settings.model', () => {})
  const mode = live.change(id, { kind: 'mode', modeId: 'auto-review' })
  const skipped = live.change(id, { kind: 'model', modelId: 'b', thinkingOptionId: 'high' })
  const last = live.change(id, { kind: 'model', modelId: 'c' })
  expect(live.read(id)).toMatchObject({ model: 'c', thinkingOptionId: 'low' })
  hold.resolve(null)
  expect(await Promise.all([mode, skipped, last])).toEqual(['applied', 'superseded', 'applied'])
  expect(fake.requests('settings.thinking')).toHaveLength(0)
  expect(fake.requests('settings.apply')).toHaveLength(0)
  expect(fake.requests('settings.model')[0]?.args).toEqual([id, 'c', guard])
})
