import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import {
  methods, PluginFeed, type Backend, type PreferenceEdit, type PreferencesFeed, type ProviderSnapshot,
} from '@openatelier/contracts-backend'
import { choices } from '../../src/client/model/choices/index.ts'
import { canSend, createChatModel, type ChatCalls, type ChatState, type Draft } from '../../src/client/model/index.ts'
import { bootstrap, fixture, flush, providers } from './fixtures.ts'

type Page = Awaited<ReturnType<Backend[typeof methods.workspaces]>>
const directory = (path: string) => ({ kind: 'directory' as const, path })
const managed = { kind: 'managed_directory' as const }
function workspace(id: string, workspaceDirectory: string, activityAt: string, archivingAt: string | null = null): Page['entries'][number] {
  return { id, workspaceDirectory, activityAt, archivingAt, name: id, workspaceKind: 'directory', scripts: [],
    status: 'done', statusEnteredAt: null, projectId: null, projectDisplayName: null, projectRootPath: null, projectKind: null }
}
function page(entries: Page['entries'], nextCursor: string | null = null): Page {
  return { requestId: 'workspaces', entries, emptyProjects: [], pageInfo: { nextCursor, prevCursor: null, hasMore: !!nextCursor } }
}

const models = [
  { provider: 'custom-a', id: 'hidden', label: 'Hidden', isSelectable: false },
  { provider: 'custom-a', id: 'a', label: 'A', isDefault: true, aliases: ['alias'],
    thinkingOptions: [{ id: 'high', label: 'High' }, { id: 'low', label: 'Low' }], defaultThinkingOptionId: 'low' },
  { provider: 'custom-a', id: 'b', label: 'B', thinkingOptions: [{ id: 'new', label: 'New' }] },
]
const custom: ProviderSnapshot = { ...providers, entries: [{
  provider: 'custom-a', enabled: true, status: 'ready', models, modes: [{ id: 'ask', label: 'Ask' }, { id: 'plan', label: 'Plan' }],
  defaultModeId: 'ask',
}, ...providers.entries] }

test('only a recent, exact, non-archiving workspace wins, including across pages', async (t) => {
  const queries: unknown[] = []
  const f = fixture({
    [methods.providers]: async (options) => { assert.equal(options?.cwd, '/repo'); return custom },
    [methods.workspaces]: async (options) => {
      queries.push(options)
      return options?.page?.cursor ? page([workspace('recent', '/repo', '2026-03-02')])
        : page([workspace('archiving', '/repo', '2026-03-05', '2026-03-06'), workspace('nested', '/repo/child', '2026-03-04'),
          workspace('old', '/repo', '2026-02-01')], 'next')
    },
  })
  const model = createChatModel({ source: directory('/repo'), provider: 'custom-a', model: 'alias', thinkingOptionId: 'high' })
  t.after(model.dispose)
  await model.connect(f.api)
  const query = { filter: { cwd: '/repo' }, sort: [{ key: 'activity_at', direction: 'desc' }] }
  assert.deepEqual(queries, [{ ...query, page: { limit: 100 } }, { ...query, page: { limit: 100, cursor: 'next' } }])
  assert.deepEqual(model.getSnapshot().choices.opening, { workspaceId: 'recent',
    config: { cwd: '/repo', provider: 'custom-a', model: 'a', modeId: 'ask', thinkingOptionId: 'high' } })
  assert.equal(f.creates.length, 0)
})

test('a missing default permits a new directory or a host-managed location, ignoring late results', async (t) => {
  const late = Promise.withResolvers<Page>()
  const f = fixture({
    [methods.bootstrap]: async () => ({ ...bootstrap, workspace: null, defaultDirectory: '/missing' }),
    [methods.workspaces]: async options => options?.filter?.cwd === '/old' ? late.promise : page([]),
    [methods.providers]: async options => options?.cwd === '/old' ? custom : providers,
  })
  const model = createChatModel()
  t.after(model.dispose)
  await model.connect(f.api)
  const state = () => model.getSnapshot().choices
  assert.equal(state().opening, undefined)
  const pick = model.commands.choices.setSource!
  pick(directory('/old'))
  pick(directory('/next'))
  assert.equal(state().opening, undefined)
  await flush()
  assert.deepEqual(state().opening, { source: directory('/next'), agent: { cwd: '/next', provider: 'codex' } })
  late.resolve(page([workspace('wrong', '/old', '2026-01-01')]))
  await flush()
  assert.equal(state().providers, providers)
  pick(managed)
  await flush()
  assert.deepEqual(state().opening, { source: managed, agent: { provider: 'codex' } })
  assert.equal(f.creates.length, 0)
})

test('preferences fill a draft, keyed by provider and model, and later ones never overwrite a manual choice', async (t) => {
  const feed = new PluginFeed<PreferencesFeed>(() => {})
  const edits: PreferenceEdit[] = []
  const model = createChatModel()
  t.after(model.dispose)
  const commands = model.commands.choices
  commands.bindPreferences!({ readPreferences: () => feed, async editPreferences(edit) { edits.push(edit) } })
  const state = () => model.getSnapshot().choices
  feed.push({ revision: 1, records: { provider: 'custom-a', recentDirectories: ['/repo'],
    providerPreferences: { 'custom-a': { model: 'alias', thinkingByModel: { alias: 'high' }, mode: 'plan' } } } })
  await flush()
  await model.connect(fixture({ [methods.providers]: async () => custom, [methods.workspaces]: async () => page([]) }).api)
  assert.deepEqual(state().selection, { provider: 'custom-a', model: 'a', modeId: 'plan', thinkingOptionId: 'high' })
  assert.deepEqual(state().source, directory('/repo'))
  assert.deepEqual(edits, [])
  await commands.setModel!('custom-a', 'hidden')
  assert.equal(state().selection?.model, 'a')
  await commands.setModel!('custom-a', 'b')
  await commands.setMode!('ask')
  feed.push({ revision: 2, records: { provider: 'claude', recentDirectories: ['/elsewhere'] } })
  await flush()
  assert.deepEqual(state().selection, { provider: 'custom-a', model: 'b', modeId: 'ask', thinkingOptionId: 'new' })
  assert.deepEqual(state().source, directory('/repo'))
  assert.deepEqual(edits, [{ provider: 'custom-a', updates: { model: 'b' } }, { provider: 'custom-a', updates: { mode: 'ask' } }])
})

const both: ProviderSnapshot = { ...custom, entries: [...custom.entries, { provider: 'custom-b', enabled: true, status: 'ready',
  models: [{ provider: 'custom-b', id: 'only', label: 'Only' }], modes: [{ id: 'free', label: 'Free' }] }] }
type Records = PreferencesFeed['records']
const preferred = (provider: string, path: string): Records => ({ provider, recentDirectories: [path] })

async function openWindow(t: TestContext, records?: Records, draft: Draft = {}, catalog = async () => both) {
  const feed = new PluginFeed<PreferencesFeed>(() => {})
  const model = createChatModel(draft)
  t.after(model.dispose)
  model.commands.choices.bindPreferences!({ readPreferences: () => feed, async editPreferences() {} })
  let revision = 0
  async function prefer(records: Records) {
    feed.push({ revision: ++revision, records })
    await flush()
  }
  if (records) await prefer(records)
  void model.connect(fixture({ [methods.providers]: catalog, [methods.workspaces]: async () => page([]) }).api)
  await flush()
  const shown = () => {
    const { selection, source, opening } = model.getSnapshot().choices
    return { selection, source, opening }
  }
  return { model, prefer, shown, draft: () => model.getSnapshot().choices.draft }
}

test('two windows show the same for an untouched conversation, and the first choice keeps both where they are', async (t) => {
  const first = await openWindow(t, preferred('custom-a', '/repo'))
  assert.equal(first.shown().selection?.provider, 'custom-a')
  await first.prefer(preferred('custom-b', '/elsewhere'))
  const second = await openWindow(t, preferred('custom-b', '/elsewhere'))
  assert.deepEqual(first.shown(), second.shown())
  assert.deepEqual([first.shown().selection?.provider, first.shown().source], ['custom-b', directory('/elsewhere')])

  await first.model.commands.choices.setMode!('free')
  const chosen = first.shown()
  await first.prefer(preferred('custom-a', '/repo'))
  assert.deepEqual(first.shown(), chosen)
  const third = await openWindow(t, preferred('custom-a', '/repo'), first.model.getSnapshot().choices.draft)
  assert.deepEqual(third.shown(), chosen)
})

test('text settles all that is shown, so choices of other conversations cannot move it', async (t) => {
  const first = await openWindow(t, preferred('custom-a', '/repo'))
  const before = first.shown()
  assert.equal(before.selection?.provider, 'custom-a')
  first.model.commands.composer.setText('delete the old files')
  assert.deepEqual(first.shown(), before)
  const changed = { ...preferred('custom-b', '/elsewhere'),
    providerPreferences: { 'custom-a': { model: 'b', mode: 'plan', options: { plan_mode: true }, thinkingByModel: { a: 'high' } } } }
  await first.prefer(changed)
  assert.deepEqual(first.shown(), before)
  const reopened = await openWindow(t, changed, first.draft())
  assert.deepEqual(reopened.shown(), before)

  const untouched = await openWindow(t, preferred('custom-a', '/repo'))
  untouched.model.commands.composer.setText('')
  await untouched.prefer(preferred('custom-b', '/elsewhere'))
  assert.equal(untouched.shown().selection?.provider, 'custom-b')
})

test('text written while providers are checked settles folder and provider now, the rest once known', async (t) => {
  const catalog = Promise.withResolvers<ProviderSnapshot>()
  const mine = { ...preferred('custom-a', '/repo'), providerPreferences: { 'custom-a': { mode: 'plan' } } }
  const { model, prefer, shown, draft } = await openWindow(t, mine, {}, () => catalog.promise)
  model.commands.composer.setText('delete the old files')
  assert.deepEqual(draft(), { source: directory('/repo'), provider: 'custom-a' })
  assert.equal(shown().opening, undefined)
  const theirs = { ...preferred('custom-b', '/elsewhere'), providerPreferences: { 'custom-a': { model: 'b', mode: 'ask' } } }
  await prefer(theirs)
  assert.deepEqual(shown().source, directory('/repo'))
  catalog.resolve(both)
  await flush()
  const agent = { provider: 'custom-a', model: 'a', modeId: 'plan', thinkingOptionId: 'low' }
  assert.deepEqual(shown().opening, { source: directory('/repo'), agent: { ...agent, cwd: '/repo' } })
  assert.deepEqual(draft(), { ...agent, source: directory('/repo'), providerOptions: {} })
  assert.deepEqual(model.getSnapshot().choices.preferences, theirs)
  await prefer({ ...theirs, provider: 'claude' })
  assert.deepEqual(shown().selection, agent)
})

test('text written before any preference arrives keeps the folder shown and takes the provider of the first one only', async (t) => {
  const catalog = Promise.withResolvers<ProviderSnapshot>()
  const { model, prefer, shown } = await openWindow(t, undefined, {}, () => catalog.promise)
  model.commands.composer.setText('early')
  await prefer(preferred('custom-b', '/repo'))
  await prefer(preferred('custom-a', '/elsewhere'))
  catalog.resolve(both)
  await flush()
  assert.deepEqual([shown().source, shown().selection?.provider], [directory('/workspace'), 'custom-b'])
})

test('a provider shown while writing stays selected if it turns out not to run, and nothing can be sent', async (t) => {
  const broken = { provider: 'custom-a', enabled: true, status: 'error' as const, error: 'broken' }
  let snapshot: ProviderSnapshot = { ...both, entries: [{ ...broken, status: 'loading' }, ...both.entries.slice(1)] }
  const { model, shown, draft } = await openWindow(t, { recentDirectories: ['/repo'] }, {}, async () => snapshot)
  model.commands.composer.setText('hello')
  assert.equal(draft().provider, 'custom-a')
  snapshot = { ...both, entries: [broken, ...both.entries.slice(1)] }
  await model.commands.choices.refreshProviders()
  assert.deepEqual([draft().provider, shown().selection, shown().opening], ['custom-a', undefined, undefined])
  await model.commands.choices.setModel!('custom-b', 'only')
  assert.deepEqual(draft(), { source: directory('/repo'), provider: 'custom-b', model: 'only', modeId: 'free', providerOptions: {} })
  assert.ok(shown().opening)
})

test('an attachment without text settles the choices while it is still uploading', async (t) => {
  const { model, draft } = await openWindow(t, preferred('custom-a', '/repo'))
  let state = model.getSnapshot()
  const part = choices({})
  const picker = part.start({ read: () => state, api: () => undefined,
    write: (change) => { state = { ...state, choices: { ...state.choices, ...change } } } })
  t.after(picker.dispose)
  picker.edited()
  assert.deepEqual(state.choices.draft, {})
  const row = { localId: 'local', position: 0, fileName: 'a.png', attachment: null, upload: 'uploading' as const, progress: 0 }
  state = { ...state, composer: { ...state.composer, attachments: [row] } }
  picker.edited()
  model.commands.composer.setText('same')
  assert.equal(state.choices.draft.provider, 'custom-a')
  assert.deepEqual(state.choices.draft, draft())
})

test('the default provider follows the order of the source, not of the answers, and what was sent is remembered', async (t) => {
  const slow = custom.entries[0]!
  const quick = { provider: 'quick', enabled: true, status: 'ready' as const, models: [], modes: [] }
  const base = createChatModel()
  t.after(base.dispose)
  const part = choices({})
  let state: ChatState = { ...base.getSnapshot(), session: { ...base.getSnapshot().session, connection: 'oa:ready' as const, bootstrap },
    choices: part.initial }
  const checking = { ...custom, entries: [{ provider: slow.provider, enabled: true, status: 'loading' as const }, quick] }
  const f = fixture({ [methods.providers]: async () => checking })
  const edits: PreferenceEdit[] = []
  const feed = new PluginFeed<PreferencesFeed>(() => {})
  const picker = part.start({ read: () => state, write: (change) => { state = { ...state, choices: { ...state.choices, ...change } } },
    api: () => f.api as ChatCalls })
  t.after(picker.dispose)
  picker.commands.bindPreferences({ readPreferences: () => feed, async editPreferences(edit) { edits.push(edit) } })
  await picker.connected()
  // Without an opening nothing can be sent.
  assert.deepEqual([state.choices.loading, state.choices.selection, state.choices.opening], [true, undefined, undefined])
  const push = (first: ProviderSnapshot['entries'][number]) =>
    picker.providers({ cwd: '/workspace', generatedAt: custom.generatedAt, entries: [first, quick] })
  push({ provider: slow.provider, enabled: true, status: 'error', error: 'broken' })
  assert.equal(state.choices.selection?.provider, 'quick')
  push(slow)
  assert.equal(state.choices.selection?.provider, slow.provider)
  assert.ok(state.choices.opening)
  assert.deepEqual(edits, [])
  picker.sent()
  assert.deepEqual(edits, [{ provider: 'custom-a', updates: { model: 'a', thinkingByModel: { a: 'low' }, mode: 'ask' } }])
  assert.deepEqual(state.choices.draft, { source: directory('/workspace'), provider: 'custom-a', model: 'a', modeId: 'ask', thinkingOptionId: 'low',
    providerOptions: {} })
})

test('refresh keeps the submitted model and strength when discovery no longer offers them', async (t) => {
  let snapshot: ProviderSnapshot = { ...custom, entries: [{ provider: 'custom-a', status: 'loading', enabled: true }] }
  const refresh: unknown[] = []
  const f = fixture({
    [methods.refreshProviders]: async (options) => { refresh.push(options); return { acknowledged: true, requestId: 'new' } },
    [methods.providers]: async () => snapshot,
  })
  const model = createChatModel({ provider: 'custom-a', model: 'alias' })
  t.after(model.dispose)
  const state = () => model.getSnapshot().choices
  await model.connect(f.api)
  assert.equal(state().opening, undefined)
  assert.equal(state().loading, true)
  assert.equal(state().draft.model, 'alias')
  snapshot = custom
  await model.commands.choices.refreshProviders()
  assert.deepEqual(refresh, [{ cwd: '/workspace' }])
  assert.equal(state().selection?.model, 'a')
  await model.commands.choices.setThinkingOption!('high')
  assert.equal(state().selection?.thinkingOptionId, 'high')
  snapshot = { ...custom, entries: [{ ...custom.entries[0]!, models: [models[0]!] }] }
  await model.commands.choices.refreshProviders()
  assert.deepEqual(state().opening, { workspaceId: 'workspace', config: {
    cwd: '/workspace', provider: 'custom-a', modeId: 'ask', model: 'a', thinkingOptionId: 'high',
  } })
  assert.equal(state().error, null)
  await model.commands.choices.setModel!('custom-a', null)
  assert.deepEqual(state().opening, { workspaceId: 'workspace', config: { cwd: '/workspace', provider: 'custom-a', modeId: 'ask' } })
})

test('a directory push wins over a late read, ignores other directories and preserves the selected provider', async (t) => {
  const base = createChatModel()
  t.after(base.dispose)
  const part = choices({ provider: 'custom-a' })
  let state: ChatState = { ...base.getSnapshot(), session: { ...base.getSnapshot().session, connection: 'oa:ready' as const, bootstrap },
    choices: part.initial }
  const late = Promise.withResolvers<ProviderSnapshot>()
  const f = fixture({ [methods.providers]: () => late.promise })
  const picker = part.start({ read: () => state, write: (change) => { state = { ...state, choices: { ...state.choices, ...change } } },
    api: () => f.api as ChatCalls })
  t.after(picker.dispose)
  const load = picker.connected()
  const payload = { cwd: '/workspace', entries: custom.entries, generatedAt: custom.generatedAt }
  picker.providers(payload)
  assert.equal(state.choices.opening, undefined)
  late.resolve(providers)
  await load
  assert.equal(state.choices.selection?.model, 'a')
  picker.providers({ ...payload, cwd: '/other', entries: [] })
  assert.equal(state.choices.selection?.model, 'a')
  picker.providers({ ...payload, entries: providers.entries })
  assert.equal(state.choices.selection?.provider, 'custom-a')
  assert.ok(state.choices.opening)
  assert.equal(state.choices.selection?.model, undefined)
  picker.disconnected()
  picker.providers(payload)
  assert.equal(state.choices.selection?.model, undefined)
})

test('a file alone keeps the conversation where it is, from before it is uploaded, while another one changes the preferences', async (t) => {
  const upload = Promise.withResolvers<never>()
  upload.promise.catch(() => {})
  const first = await openWindow(t, preferred('custom-a', '/repo'))
  const seen = first.shown()
  void first.model.commands.composer.addFiles!([new File(['a'], 'a.txt')], () => upload.promise)
  await flush()
  assert.equal(first.model.getSnapshot().composer.attachments[0]?.attachment, null)
  await first.prefer(preferred('custom-b', '/elsewhere'))
  assert.deepEqual([first.shown().selection?.provider, first.shown().source], [seen.selection?.provider, seen.source])
  // One that was only looked at still goes along.
  const second = await openWindow(t, preferred('custom-a', '/repo'))
  await second.prefer(preferred('custom-b', '/elsewhere'))
  assert.deepEqual([second.shown().selection?.provider, second.shown().source], ['custom-b', directory('/elsewhere')])
  upload.reject(new Error('stopped'))
  await flush()
})

type Offered = NonNullable<ProviderSnapshot['entries'][number]['models']>

test('a draft retains removed choices on reload and accepts a new choice from another window', async (t) => {
  const mine = { ...preferred('custom-a', '/repo'), providerPreferences: { 'custom-a': { model: 'a', thinkingByModel: { a: 'high' } } } }
  const push = (items: Offered) => ({ cwd: '/repo', generatedAt: both.generatedAt, entries: [
    { ...both.entries[0]!, models: items }, ...both.entries.slice(1),
  ] })
  for (const typed of [false, true]) {
    const { model, draft } = await openWindow(t, mine)
    if (!typed) {
      await model.commands.choices.setModel!('custom-a', 'a')
      await model.commands.choices.setThinkingOption!('high')
    }
    model.commands.composer.setText('unfinished')
    const original = draft()
    assert.equal(original.model, 'a')
    assert.equal(original.thinkingOptionId, 'high')
    for (const available of [
      [{ ...models[1]!, thinkingOptions: [{ id: 'low', label: 'Low' }] }], [models[2]!],
    ] satisfies Offered[]) {
      const update = push(available)
      model.receiveProviders(update)
      const state = model.getSnapshot().choices
      assert.ok(state.opening)
      assert.equal(state.error, null)
      assert.ok(canSend(model.getSnapshot()))
      assert.deepEqual(state.draft, original)
      assert.equal(state.selection?.model, 'a')
      assert.equal(state.selection?.thinkingOptionId, 'high')
      const again = await openWindow(t, mine, original, async () => ({ ...both, ...update }))
      assert.deepEqual(again.shown().opening, state.opening)
      assert.deepEqual(again.draft(), original)
      assert.equal(again.model.getSnapshot().choices.error, null)
    }
    const other = await openWindow(t, mine)
    await other.model.commands.choices.setModel!('custom-a', 'b')
    model.reconcile({ ...other.draft(), text: 'unfinished' })
    assert.equal(model.getSnapshot().choices.selection?.model, 'b')
    assert.equal(model.getSnapshot().choices.error, null)
    assert.ok(model.getSnapshot().choices.opening)
  }
})

test('a draft following preferences uses offered defaults when its preferred model or strength disappears', async (t) => {
  const mine = { ...preferred('custom-a', '/repo'), providerPreferences: { 'custom-a': { model: 'a', thinkingByModel: { a: 'high' } } } }
  const { model, shown, draft } = await openWindow(t, mine)
  assert.equal(shown().selection?.thinkingOptionId, 'high')
  const update = (available: Offered) => model.receiveProviders({
    cwd: '/repo', generatedAt: both.generatedAt, entries: [{ ...both.entries[0]!, models: available }],
  })
  update([{ ...models[1]!, thinkingOptions: [{ id: 'low', label: 'Low' }] }])
  assert.equal(shown().selection?.thinkingOptionId, 'low')
  assert.ok(shown().opening)
  update([models[2]!])
  assert.equal(shown().selection?.model, 'b')
  assert.equal(shown().selection?.thinkingOptionId, 'new')
  assert.ok(shown().opening)
  assert.deepEqual(draft(), {})
  model.receiveProviders({ cwd: '/repo', generatedAt: both.generatedAt, entries: both.entries.slice(-1) })
  assert.equal(shown().selection?.provider, 'custom-b')
  assert.ok(shown().opening)
  assert.equal(model.getSnapshot().choices.error, null)
})

test('an absent model, strength or provider reaches the backend, and a refusal keeps text and attachments in place', async (t) => {
  const attachment = { type: 'uploaded_file', id: 'f', fileName: 'a.txt', mimeType: 'text/plain', size: 3, path: '/uploads/f' } as const
  const selected = { provider: 'custom-a', model: 'a', thinkingOptionId: 'high' }
  for (const entries of [
    [{ ...custom.entries[0]!, models: [models[2]!], modes: [{ id: 'first', label: 'First' }] }],
    [{ ...custom.entries[0]!, models: [{ ...models[1]!, thinkingOptions: [{ id: 'low', label: 'Low' }] }] }],
    [],
  ] satisfies ProviderSnapshot['entries'][]) {
    const chat = createChatModel({ ...selected, modeId: 'gone', text: '  draft  ', attachments: [attachment] })
    t.after(chat.dispose)
    const create = t.mock.fn(async (_input: Parameters<Backend[typeof methods.create]>[0]) => {
      throw new Error('provider rejected the selection')
    })
    const { api } = fixture({ [methods.providers]: async () => custom, [methods.create]: create })
    await chat.connect(api)
    chat.receiveProviders({ cwd: '/workspace', generatedAt: custom.generatedAt, entries })
    assert.equal(chat.getSnapshot().choices.error, null)
    assert.ok(canSend(chat.getSnapshot()))
    await chat.commands.composer.send()
    const modeId = entries[0]?.modes?.[0]?.id
    assert.equal(create.mock.callCount(), 1)
    const [request] = create.mock.calls[0]!.arguments
    assert.deepEqual(request?.config, { ...selected, cwd: '/workspace', ...(modeId && { modeId }) })
    const { composer } = chat.getSnapshot()
    assert.deepEqual(composer.kept.map(({ id, failure, ...message }) => message),
      [{ text: 'draft', attachments: [attachment], step: 'failed', reason: 'provider rejected the selection' }])
  }
})

test('cold discovery waits in source order and only settles the provider once it can run', async (t) => {
  const pending = { provider: 'custom-a', enabled: true, status: 'loading' as const }
  const second = both.entries.at(-1)!
  const cold = { ...both, entries: [pending, { ...second, status: 'loading' as const }] }
  for (const outcome of ['ready', 'unavailable', 'error', 'manual']) {
    const { model, shown, draft } = await openWindow(t, {}, {}, async () => cold)
    const push = (first: ProviderSnapshot['entries'][number]) =>
      model.receiveProviders({ cwd: '/workspace', generatedAt: both.generatedAt, entries: [first, second] })
    model.commands.composer.setText('first')
    assert.deepEqual(draft(), { source: directory('/workspace') })
    push(pending)
    assert.deepEqual(draft(), { source: directory('/workspace') })
    assert.equal(shown().opening, undefined)
    if (outcome === 'manual') {
      model.commands.choices.setProvider(second.provider)
      assert.ok(canSend(model.getSnapshot()))
    }
    if (outcome === 'unavailable' || outcome === 'error') push({ ...pending, status: outcome })
    else push(custom.entries[0]!)
    const selected = outcome === 'ready' ? 'custom-a' : second.provider
    assert.equal(shown().selection?.provider, selected)
    assert.equal(draft().provider, selected)
    assert.ok(canSend(model.getSnapshot()))
    push(custom.entries[0]!)
    assert.equal(shown().selection?.provider, selected)
  }
})

test('a remembered provider is immediately locked when typing even if every provider is checking', async (t) => {
  const cold = { ...both, entries: both.entries.map(entry => ({ ...entry, status: 'loading' as const })) }
  const { model, shown, draft } = await openWindow(t, preferred('custom-a', '/repo'), {}, async () => cold)
  model.commands.composer.setText('first')
  assert.deepEqual(draft(), { source: directory('/repo'), provider: 'custom-a' })
  model.receiveProviders({ cwd: '/repo', generatedAt: both.generatedAt, entries: [
    { ...cold.entries[0]!, status: 'error' }, both.entries.at(-1)!,
  ] })
  assert.equal(draft().provider, 'custom-a')
  assert.equal(shown().opening, undefined)
})
