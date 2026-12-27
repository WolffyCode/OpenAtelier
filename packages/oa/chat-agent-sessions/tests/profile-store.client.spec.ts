import { createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import type { MutableDaemonConfig, ProviderSnapshotEntry } from '@openatelier/backend-contract'
import { expect, it } from 'vitest'
import { ProfileStore, profileChoice } from '../src/client/profiles/store.ts'

const original = {
  id: 'one', provider: 'codex', name: 'One', modeId: 'auto', model: 'small', thinkingOptionId: 'low', options: { fast_mode: true },
  featureValues: { fast_mode: true }, systemPrompt: '  only when creating  ', extra: { nested: true },
}
const other = { name: 'Two', id: 'two', provider: 'claude' }
const catalog = {
  provider: 'codex', status: 'ready', enabled: true, defaultModeId: 'auto', modes: [{ id: 'auto', label: 'Auto' }],
  models: [{
    id: 'small', provider: 'codex', label: 'Small', defaultThinkingOptionId: 'medium',
    thinkingOptions: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }],
  }],
} satisfies ProviderSnapshotEntry

function setup() {
  const fake = createFakeBackend()
  let config: MutableDaemonConfig = {
    agentProfiles: [original, other], providers: {}, metadataGeneration: { providers: [] },
    mcp: { injectIntoAgents: false }, browserTools: { enabled: false }, autoArchiveAfterMerge: false,
    enableTerminalAgentHooks: false, appendSystemPrompt: '',
  }
  fake.answer('config.get', () => config)
  fake.answer('config.patch', ({ agentProfiles }) => {
    const echoed = agentProfiles?.map(({ featureValues, options, ...entry }) => {
      const existing = config.agentProfiles?.find(item => item.id === entry.id && item.provider === entry.provider)
      const merged = { ...options ?? existing?.options, ...featureValues }
      if (!Object.keys(merged).length) return entry
      return { ...entry, options: merged, featureValues: merged }
    })
    config = { ...config, agentProfiles: echoed }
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
  const { featureValues: _echo, ...fields } = original
  expect(fake.requests('config.patch').at(-1)?.args).toEqual([{ agentProfiles: [{ ...fields, name: 'Changed' }, saved[1]] }])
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
  expect((await store.forCreation(selection, selection.choice)).systemPrompt).toBe(original.systemPrompt)
  await store.write({ kind: 'remove', original })
  await expect(store.forCreation(selection, selection.choice)).rejects.toMatchObject({ code: 'OA_PROFILE_REMOVED' })
  const otherProvider = { provider: 'claude', model: 'large', systemPrompt: 'not for this provider' }
  expect(await store.forCreation(selection, otherProvider)).toEqual({ provider: 'claude', model: 'large' })
})

it('applies only specified settings on the current provider, stages others and rejects unavailable providers', () => {
  expect(profileChoice(original, catalog, { provider: 'codex' })).toEqual({
    kind: 'apply', config: { modelId: 'small', modeId: 'auto', thinkingOptionId: 'low', options: { fast_mode: true } },
  })
  const minimal = { ...other, provider: 'codex', modeId: 'auto', systemPrompt: 'not sent' }
  expect(profileChoice(minimal, catalog, { provider: 'codex' })).toEqual({ kind: 'apply', config: { modeId: 'auto' } })
  const move = profileChoice(original, catalog, { provider: 'claude' })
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

it('sends only current options when changing a switch, and an explicit empty object when changing providers', async () => {
  const { fake, store } = setup()
  await store.write({ kind: 'edit', original, fields: { options: { fast_mode: false } } })
  const updated = store.profiles.getSnapshot()[0]
  if (!updated) throw new Error('Missing entry')
  expect(updated.options).toEqual({ fast_mode: false })
  await store.write({ kind: 'edit', original: updated, fields: { provider: 'claude' } })
  const sent = fake.requests('config.patch').map(item => item.args[0].agentProfiles?.[0])
  expect(sent.map(item => item?.options)).toEqual([{ fast_mode: false }, {}])
  for (const entry of sent) expect(entry).not.toHaveProperty('featureValues')
})

it('never substitutes a default model or permission in a live profile', () => {
  const preset = { ...original, provider: 'claude', model: 'unlisted', modeId: 'retired' }
  const provider = { ...catalog, provider: 'claude' }
  expect(profileChoice(preset, provider, { provider: 'claude' })).toEqual({
    kind: 'apply', config: { modelId: 'unlisted', thinkingOptionId: 'low', options: original.options },
  })
  expect(profileChoice(preset, provider)).toMatchObject({ kind: 'draft', choice: { model: 'small', modeId: 'auto' } })
})

it('waits for the ongoing profile read before resolving the first message', async () => {
  const { host, fake } = setup()
  const originalConfig = await host.config.get()
  const loading = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.get', () => loading.promise)
  const store = new ProfileStore(host.config)
  const refresh = store.reload()
  const selection = profileChoice(original, catalog)
  if (selection.kind !== 'draft') throw new Error('Expected draft')
  const first = store.forCreation(selection, selection.choice)
  loading.resolve(originalConfig)
  await refresh
  expect((await first).systemPrompt).toBe(original.systemPrompt)
  expect(fake.requests('config.get')).toHaveLength(2)
})

it('reads an unloaded list and distinguishes deleted and reassigned profiles without applying a different provider’s prompt', async () => {
  const { host, store } = setup()
  const selection = profileChoice(original, catalog)
  if (selection.kind !== 'draft') throw new Error('Expected draft')
  const unopened = new ProfileStore(host.config)
  expect((await unopened.forCreation(selection, selection.choice)).systemPrompt).toBe(original.systemPrompt)
  await store.write({ kind: 'edit', original, fields: { provider: 'claude' } })
  await expect(store.forCreation(selection, selection.choice)).rejects.toMatchObject({ code: 'OA_PROFILE_PROVIDER_CHANGED' })
  const changed = store.profiles.getSnapshot()[0]
  if (!changed) throw new Error('Missing profile')
  await store.write({ kind: 'remove', original: changed })
  await expect(store.forCreation(selection, selection.choice)).rejects.toMatchObject({ code: 'OA_PROFILE_REMOVED' })
})

it.each([{ models: catalog.models }, { models: [] }])('keeps the live profile effort even without a matching model: %o', ({ models }) => {
  const selected = { ...original, model: 'not-listed', thinkingOptionId: 'custom' }
  const result = profileChoice(selected, { ...catalog, models }, { provider: original.provider })
  expect(result).toMatchObject({ kind: 'apply', config: { modelId: 'not-listed', thinkingOptionId: 'custom' } })
})

it('keeps an effort outside the default model list without forcing a model on the live conversation', () => {
  const profile = { ...other, provider: 'codex', thinkingOptionId: 'custom' }
  const current = { provider: 'codex' }
  expect(profileChoice(profile, catalog, current)).toEqual({ kind: 'apply', config: { thinkingOptionId: 'custom' } })
  expect(profileChoice({ ...profile, thinkingOptionId: '  ' }, catalog, current)).toEqual({ kind: 'apply', config: {} })
})

it('reads again after a failed first read, and ignores the failure of a superseded read', async () => {
  const { host, fake } = setup()
  const selection = profileChoice(original, catalog)
  if (selection.kind !== 'draft') throw new Error('Expected draft')
  const config = await host.config.get()
  const lost = createBackendError({ message: 'No response', code: 'DAEMON_REQUEST_TIMEOUT' })
  const store = new ProfileStore(host.config)
  fake.answer('config.get', () => { throw lost })
  await expect(store.reload()).rejects.toMatchObject({ code: lost.code })
  await expect(store.forCreation(selection, selection.choice)).rejects.toMatchObject({ code: lost.code, message: 'No response' })
  expect(fake.requests('config.get')).toHaveLength(3)
  const slow = Promise.withResolvers<MutableDaemonConfig>()
  fake.answer('config.get', () => slow.promise)
  const superseded = store.reload()
  const first = store.forCreation(selection, selection.choice)
  fake.answer('config.get', () => config)
  await store.reload()
  slow.reject(lost)
  await superseded
  expect((await first).systemPrompt).toBe(original.systemPrompt)
})

it('says that a profile deleted elsewhere is gone instead of asking to reopen it', async () => {
  const { store } = setup()
  await store.write({ kind: 'remove', original })
  await expect(store.write({ kind: 'edit', original, fields: { name: 'Late' } })).rejects.toMatchObject({ code: 'OA_PROFILE_REMOVED' })
})

it('waits for a newer read that supersedes the initial lookup started by creation', async () => {
  const { host, fake } = setup()
  const config = await host.config.get()
  const store = new ProfileStore(host.config)
  const first = Promise.withResolvers<MutableDaemonConfig>()
  const next = Promise.withResolvers<MutableDaemonConfig>()
  const selection = { id: original.id, choice: { provider: original.provider } }
  fake.answer('config.get', () => first.promise)
  const creating = store.forCreation(selection, selection.choice)
  fake.answer('config.get', () => next.promise)
  const latest = store.reload()
  first.reject(new Error('superseded'))
  next.resolve(config)
  await latest
  expect((await creating).systemPrompt).toBe(original.systemPrompt)
})
