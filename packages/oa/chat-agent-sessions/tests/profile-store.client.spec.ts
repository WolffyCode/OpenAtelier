import { createFakeBackend } from '@openatelier/backend-client/testing'
import type { MutableDaemonConfig, ProviderSnapshotEntry } from '@openatelier/backend-contract'
import { expect, it } from 'vitest'
import { ProfileStore, profileChoice } from '../src/client/profiles/store.ts'

const original = {
  id: 'one', provider: 'codex', name: 'One', modeId: 'auto', model: 'small', thinkingOptionId: 'low', options: { fast_mode: true },
  systemPrompt: '  only when creating  ', extra: { nested: true },
}
const other = { name: 'Two', id: 'two', provider: 'claude' }
const catalog: ProviderSnapshotEntry = {
  provider: 'codex', status: 'ready', enabled: true, defaultModeId: 'auto', modes: [{ id: 'auto', label: 'Auto' }],
  models: [{
    id: 'small', provider: 'codex', label: 'Small', defaultThinkingOptionId: 'medium',
    thinkingOptions: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }],
  }],
}

function setup() {
  const fake = createFakeBackend()
  let config: MutableDaemonConfig = {
    agentProfiles: [original, other], providers: {}, metadataGeneration: { providers: [] },
    mcp: { injectIntoAgents: false }, browserTools: { enabled: false }, autoArchiveAfterMerge: false,
    enableTerminalAgentHooks: false, appendSystemPrompt: '',
  }
  fake.answer('config.get', () => config)
  fake.answer('config.patch', ({ agentProfiles }) => {
    config = { ...config, agentProfiles }
    return config
  })
  const host = fake.backend.host(fake.hostId)
  const store = new ProfileStore(host.config)
  store.accept(config)
  return { fake, store, host }
}

it('edits the latest list, preserving unseen fields and system prompts even when another window edits another row', async () => {
  const { fake, store, host } = setup()
  const second = new ProfileStore(host.config)
  await second.reload()
  await second.write({ kind: 'edit', original: other, fields: { name: 'Another' } })
  await store.write({ kind: 'edit', original, fields: { name: 'Changed' } })
  const saved = [{ ...original, name: 'Changed' }, { ...other, name: 'Another' }]
  expect(fake.requests('config.patch').at(-1)?.args).toEqual([{ agentProfiles: saved }])
  await expect(second.write({ kind: 'edit', original, fields: { name: 'Stale' } })).rejects.toMatchObject({ code: 'OA_PROFILE_CONFLICT' })
  expect(fake.requests('config.patch')).toHaveLength(2)
  await second.reload()
  expect(second.profiles.getSnapshot()).toEqual(saved)
})

it('serializes copy and creation, assigns fresh ids, moves by id and removes only the chosen entry', async () => {
  const { store, fake } = setup()
  await Promise.all([
    store.write({ kind: 'copy', original, fields: { name: 'Copy' } }),
    store.write({ kind: 'create', fields: { name: 'New', provider: 'claude' } }),
  ])
  const [first, copy, third, created] = store.profiles.getSnapshot()
  if (!copy || !created) throw new Error('Expected four entries')
  expect([first, third]).toEqual([original, other])
  expect(copy.id).toMatch(/^[\da-f-]{36}$/)
  expect(copy).toEqual({ ...original, name: 'Copy', id: copy.id })
  expect(created.id).not.toEqual(copy.id)
  await store.write({ kind: 'move', original: created, targetId: 'one' })
  await store.write({ kind: 'remove', original: other })
  expect(store.profiles.getSnapshot()).toEqual([created, original, copy])
  expect(fake.requests('config.get')).toHaveLength(4)
})

it('resets model-dependent fields on model edits and all provider-dependent fields on provider edits', async () => {
  const { store } = setup()
  await store.write({ kind: 'edit', original, fields: { model: 'big' } })
  const changed = store.profiles.getSnapshot()[0]
  if (!changed) throw new Error('Missing edited entry')
  expect(changed.modeId).toBe('auto')
  expect(changed.thinkingOptionId).toBeUndefined()
  expect(changed.options).toBeUndefined()
  await store.write({ kind: 'edit', original: changed, fields: { provider: 'claude' } })
  expect(store.profiles.getSnapshot()[0]).toEqual({ ...other, id: 'one', name: 'One', systemPrompt: original.systemPrompt, extra: original.extra })
})

it('resolves retired settings, replaces the draft and looks up the current prompt only when starting', async () => {
  const { store } = setup()
  const retired = { ...original, modeId: 'gone', thinkingOptionId: 'gone' }
  const selection = profileChoice(retired, catalog)
  if (selection.kind !== 'draft') throw new Error('Expected draft')
  expect(selection.choice).toEqual({ provider: 'codex', model: 'small', modeId: 'auto', thinkingOptionId: 'medium', providerOptions: original.options })
  expect(store.forCreation(selection.id, selection.choice).systemPrompt).toBe(original.systemPrompt)
  await store.write({ kind: 'remove', original })
  expect(() => store.forCreation(selection.id, selection.choice)).toThrow()
})

it('applies only specified settings on the current provider, stages others and rejects unavailable providers', () => {
  expect(profileChoice(original, catalog, { provider: 'codex', model: 'small' })).toEqual({
    kind: 'apply', config: { modelId: 'small', modeId: 'auto', thinkingOptionId: 'low', options: { fast_mode: true } },
  })
  const minimal = { ...other, provider: 'codex', modeId: 'auto', systemPrompt: 'not sent' }
  expect(profileChoice(minimal, catalog, { provider: 'codex', model: 'small' })).toEqual({ kind: 'apply', config: { modeId: 'auto' } })
  const move = profileChoice(original, catalog, { provider: 'claude', model: null })
  expect(move).toMatchObject({ kind: 'move', choice: { provider: 'codex', model: 'small' } })
  expect(move).not.toHaveProperty('choice.systemPrompt')
  expect(profileChoice(original, { ...catalog, enabled: false }).kind).toBe('disabled')
  expect(profileChoice(original, undefined).kind).toBe('missing')
  expect(profileChoice(original, { ...catalog, status: 'loading' }).kind).toBe('loading')
})

it('restricts edits to editor fields even if the supplied object contains hidden properties', async () => {
  const { store } = setup()
  const fields = { name: 'Renamed', systemPrompt: '', extra: { nested: false } }
  await store.write({ kind: 'edit', original, fields })
  expect(store.profiles.getSnapshot()[0]).toEqual({ ...original, name: fields.name })
})
