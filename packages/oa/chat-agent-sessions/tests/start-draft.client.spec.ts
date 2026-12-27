// @vitest-environment jsdom
/** First-message creation, including the period when the server has a workspace but the window has no reply. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { agentSnapshot, createBackendError, createFakeBackend, type SnapshotOf } from '@openatelier/backend-client/testing'
import type { BackendCalls, PluginId } from '@openatelier/backend-contract'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { draftCreationKey } from '../src/client/directory/creation-key.ts'
import { DraftStore, newDraftId, type DraftPlace } from '../src/client/directory/draft-store.ts'
import { workspaceLocales } from '../src/client/workspaces/locales.ts'
import { startDraft } from '../src/client/directory/start-draft.ts'

type Input = Parameters<typeof startDraft>[0]
type WorkspaceResult = Awaited<ReturnType<BackendCalls['workspace.create']>>
type Workspace = SnapshotOf<'workspace.watch'>['entries'][number]
const project = { kind: 'project', path: '/repo' } as const
const branch = { kind: 'workspace', path: '/checkout', workspaceId: 'branch' } as const
const existing: Workspace = {
  id: 'active', workspaceDirectory: project.path, projectId: 'project', projectDisplayName: 'Test',
  projectRootPath: project.path, projectKind: 'git', workspaceKind: 'checkout', name: 'Test',
  archivingAt: null, status: 'done', statusEnteredAt: null, activityAt: null, scripts: [],
}
const agent = agentSnapshot({ id: 'accepted' })
const success = { agent, error: null, workspace: existing, setupTerminalId: null, requestId: 'request' }
const text = 'A first message'
const image = { mimeType: 'image/png', data: 'aW1hZ2U=' }
const file = { type: 'text', mimeType: 'text/plain', text: 'selection' } as const
const origin = { agentId: 'previous', title: 'Source', attachment: { ...file, contextKind: 'chat_history', text: 'history' } } as const
const choice = {
  provider: 'custom', model: 'small', thinkingOptionId: 'high', modeId: 'plan', systemPrompt: 'preset', providerOptions: { fast: true },
}

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.restoreAllMocks() })

function setup(place: DraftPlace = project) {
  const fake = createFakeBackend()
  const host = fake.backend.host(fake.hostId)
  const id = newDraftId()
  const drafts = new DraftStore()
  drafts.open(id, place)
  const cards = new Map([[id, place]])
  drafts.keep(cards)
  let entries: Workspace[] = []
  const workspaces = {
    active: async () => entries,
    projectIdAt: vi.fn(async (path: string) => entries.find(item => item.projectRootPath === path)?.projectId ?? undefined),
    workspaceAt: vi.fn(async (path: string) => entries.find(item =>
      item.workspaceDirectory === path && !item.archivingAt && !item.background)),
    hasWorkspace: vi.fn(async (key: string) => entries.some(item => item.id === key)),
  }
  const input = {
    host, id, drafts, workspaces, words: workspaceLocales.zh, defaults: { provider: 'test' }, text, prepare: async () => ({}),
    showPending: vi.fn(), hidePending: vi.fn(), accept: vi.fn(), echo: vi.fn(), clear: vi.fn(),
  } satisfies Input
  fake.answer('chat.create', () => agent)
  fake.answer('workspace.create', () => success)

  async function snapshot(...list: Workspace[]) {
    fake.answerWatch('workspace.watch', () => ({
      subscriptionId: 'sub', requestId: 'list', entries: list, emptyProjects: [],
      pageInfo: { nextCursor: null, prevCursor: null, hasMore: false },
    }))
    const watch = host.workspace.watch()
    try {
      for await (const item of watch) {
        if (item.kind === 'snapshot') entries = item.value.entries
        break
      }
    } finally {
      watch.dispose()
    }
  }
  return { input, fake, id, drafts, cards, workspaces, snapshot }
}

function failure(failedStage: 'workspace' | 'agent' | 'prompt', outcomeUnknown: boolean): WorkspaceResult {
  return {
    workspace: failedStage === 'workspace' ? null : existing, setupTerminalId: null, requestId: 'request', error: '原话',
    creation: {
      kind: 'workspace', phase: 'failed', idempotencyKey: 'key', revision: 2, error: '原话',
      agentId: agent.id, workspaceId: existing.id, failedStage, outcomeUnknown,
    },
  }
}

it('submits once on the original workspace, with one fork attachment and a key over the complete request', async () => {
  const { input, id, fake, drafts, workspaces } = setup(branch)
  drafts.open(id, branch, { origin, choice })
  const pending = Promise.withResolvers<typeof agent>()
  fake.answer('chat.create', () => pending.promise)
  const files = { images: [image], attachments: [file] }
  const first = startDraft({ ...input, prepare: async () => files })
  expect(drafts.busy(id)).toBe(true)
  drafts.setPlace(id, { kind: 'none' })
  drafts.choose(id, { provider: 'other' })
  expect(drafts.placeOf(id)).toEqual(branch)
  expect(drafts.record(id).choice).toEqual(choice)
  expect(await startDraft(input)).toEqual({ kind: 'busy' })
  expect(input.clear).not.toHaveBeenCalled()
  pending.resolve(agent)
  expect(await first).toEqual({ kind: 'created', agentId: agent.id })
  const request = {
    ...choice, initialPrompt: text, workspaceId: branch.workspaceId, cwd: branch.path, clientMessageId: id + ':initial-message',
    images: [image], attachments: [file, origin.attachment],
  }
  expect(fake.requests('chat.create')).toEqual([{ args: [{ ...request, idempotencyKey: draftCreationKey(id, request) }], skippedHooks: [] }])
  expect(files.attachments).toEqual([file])
  expect(workspaces.workspaceAt).not.toHaveBeenCalled()
  expect(fake.requests('workspace.create')).toHaveLength(0)
  expect(drafts.record(id)).toEqual({ created: agent.id })
  expect(drafts.busy(id)).toBe(false)
})

it('never duplicates the fork context already supplied by attachment preparation', async () => {
  const { input, drafts, id, fake } = setup(branch)
  drafts.open(id, branch, { origin })
  await startDraft({ ...input, prepare: async () => ({ attachments: [{ ...origin.attachment }] }) })
  expect(fake.requests('chat.create')[0]?.args[0].attachments).toEqual([origin.attachment])
})

it('uses the exact active project workspace, with no model override, across three drafts', async () => {
  const { input, fake, drafts, snapshot } = setup()
  await snapshot({ ...existing, id: 'nested', workspaceDirectory: '/repo/sub' },
    { ...existing, id: 'closing', archivingAt: 'now' }, { ...existing, id: 'background', background: true }, existing)
  for (const id of [input.id, newDraftId(), newDraftId()]) {
    drafts.open(id, project)
    await startDraft({ ...input, id })
  }
  const calls = fake.requests('chat.create')
  expect(calls).toHaveLength(3)
  for (const { args: [request] } of calls) {
    expect(request).toMatchObject({ provider: 'test', cwd: '/repo', workspaceId: 'active' })
    expect(request).not.toHaveProperty('model')
  }
  expect(fake.requests('workspace.create')).toHaveLength(0)
})

it('sends directory cwd inside the first agent and persists the route before the call without text, files or images', async () => {
  const { fake, input, id } = setup()
  let saved: string | null = null
  fake.answer('workspace.create', () => {
    saved = localStorage.getItem('oa.drafts')
    return success
  })
  await startDraft({ ...input, prepare: async () => ({ images: [image], attachments: [file] }) })
  expect(saved).toContain('fingerprint')
  expect(saved).toContain('directory')
  for (const value of [text, image.data, file.text]) expect(saved).not.toContain(value)
  const request = {
    source: { kind: 'directory', path: project.path },
    agent: { provider: 'test', cwd: project.path, initialPrompt: text, clientMessageId: id + ':initial-message', images: [image], attachments: [file] },
  }
  expect(fake.requests('workspace.create')[0]?.args).toEqual([{ ...request, idempotencyKey: draftCreationKey(id, request) }])
})

it('asks for a separate managed directory per draft, never passing cwd', async () => {
  const { fake, input, drafts } = setup({ kind: 'none' })
  const other = newDraftId()
  drafts.open(other, { kind: 'none' })
  await startDraft(input)
  await startDraft({ ...input, id: other })
  const calls = fake.requests('workspace.create')
  expect(calls).toHaveLength(2)
  expect(new Set(calls.map(call => call.args[0].idempotencyKey)).size).toBe(2)
  for (const { args: [request] } of calls) {
    expect(request.source).toEqual({ kind: 'managed_directory' })
    expect(request.agent).not.toHaveProperty('cwd')
    expect(request.agent).not.toHaveProperty('config')
  }
})

it('persists the receipt before updating the list, echo, both tabs and composer, in order', async () => {
  const { input, drafts, id, fake } = setup()
  const tabs = [id.toString(), id.toString()]
  const order: string[] = []
  const stop = drafts.created.subscribe(() => {
    const created = drafts.created.getSnapshot().get(id)
    if (created) tabs.fill(created)
    order.push('tabs')
  })
  await startDraft({
    ...input,
    accept(snapshot) {
      expect(snapshot).toEqual(agent)
      expect(new DraftStore().created.getSnapshot().get(id)).toBe(agent.id)
      order.push('snapshot')
    },
    echo(target, messageId) {
      expect([target, messageId]).toEqual([agent.id, id + ':initial-message'])
      order.push('echo')
    },
    clear() { order.push('clear') },
  })
  stop()
  expect(order).toEqual(['snapshot', 'echo', 'tabs', 'clear'])
  expect(tabs).toEqual([agent.id, agent.id])
  expect(input.showPending).toHaveBeenCalledWith(id + ':initial-message')
  expect(input.hidePending).toHaveBeenCalledOnce()
  expect(await startDraft(input)).toEqual({ kind: 'created', agentId: agent.id })
  expect(fake.requests('workspace.create')).toHaveLength(1)
})

it('recovers an unswitched tab after leaving its canvas and reloading, even if the agent is absent from the list', async () => {
  const { input, cards, drafts, id } = setup()
  const pending = startDraft(input)
  drafts.keep(cards)
  await pending
  const reopened = new DraftStore()
  reopened.keep(cards)
  expect(reopened.created.getSnapshot().get(id)).toBe(agent.id)
  reopened.keep(new Map())
  expect(reopened.placeOf(id)).toBeUndefined()
  expect(await startDraft({ ...input, drafts: reopened })).toEqual({ kind: 'missing' })
})

it('opens a card in another browser with just its location and the local default provider', async () => {
  const { input, cards, fake, drafts, id } = setup()
  drafts.choose(id, choice)
  localStorage.clear()
  const other = new DraftStore()
  other.keep(cards)
  expect(other.record(id)).toEqual({})
  await startDraft({ ...input, drafts: other, text: 'next' })
  expect(fake.requests('workspace.create')[0]?.args[0].agent).toMatchObject({ provider: 'test', cwd: project.path, initialPrompt: 'next' })
})

it.each([
  { stage: 'workspace', unknown: false, mayExist: false, keep: false },
  { stage: 'agent', unknown: false, mayExist: false, keep: true },
  { stage: 'workspace', unknown: true, mayExist: false, keep: false },
  { stage: 'agent', unknown: true, mayExist: true, keep: true },
  { stage: 'prompt', unknown: true, mayExist: true, keep: true },
] as const)('handles failure at $stage with outcomeUnknown=$unknown', async ({ stage, unknown, mayExist, keep }) => {
  const { input, drafts, id, fake, snapshot } = setup()
  drafts.choose(id, choice)
  fake.answer('workspace.create', () => failure(stage, unknown))
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: '原话', mayExist })
  expect(Boolean(drafts.record(id).attempt)).toBe(keep)
  expect(drafts.record(id).choice).toEqual(choice)
  expect(drafts.placeOf(id)).toEqual(project)
  expect(input.clear).not.toHaveBeenCalled()
  expect(input.accept).not.toHaveBeenCalled()
  expect(drafts.busy(id)).toBe(false)
  await snapshot(existing)
  await startDraft(input)
  expect(fake.requests('chat.create')).toHaveLength(keep ? 0 : 1)
})

it('keeps the draft on prompt failure even when the response carries the created agent', async () => {
  const { input, fake, snapshot } = setup()
  fake.answer('workspace.create', () => ({ ...failure('prompt', true), agent }))
  expect(await startDraft(input)).toMatchObject({ kind: 'rejected', mayExist: true })
  await snapshot(existing)
  expect(await startDraft(input)).toMatchObject({ kind: 'rejected', mayExist: true })
  const [first, retry] = fake.requests('workspace.create')
  expect(first?.args).toEqual(retry?.args)
  await startDraft({ ...input, text: text + '!' })
  expect(fake.requests('chat.create')[0]?.args[0].idempotencyKey).not.toBe(first?.args[0].idempotencyKey)
})

it.each(['原话', null])('treats a missing agent without creation details as uncertain (error=%s)', async (error) => {
  const { input, fake, drafts, id } = setup()
  fake.answer('workspace.create', () => ({ workspace: null, error, setupTerminalId: null, requestId: 'request' }))
  expect(await startDraft(input)).toEqual({ kind: 'rejected', mayExist: true, message: error ?? undefined })
  expect(drafts.record(id).attempt).toBeDefined()
})

it.each([
  { code: 'directory_not_found', mayExist: false },
  { code: 'provider_unavailable', mayExist: false },
  { code: 'other', mayExist: true },
])('uses fields rather than the wording of chat errors ($code)', async ({ code, mayExist }) => {
  const { input, fake, drafts, id } = setup(branch)
  fake.answer('chat.create', () => { throw createBackendError({ message: 'same error', code }) })
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: 'same error', mayExist })
  expect(Boolean(drafts.record(id).attempt)).toBe(mayExist)
})

it('warns of a possible conversation on an unclassified chat failure and drops a vanished workspace on retry', async () => {
  const { input, fake, snapshot } = setup()
  await snapshot(existing)
  fake.answer('chat.create', () => { throw new Error('Directory not found') })
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: 'Directory not found', mayExist: true })
  await snapshot({ ...existing, id: 'another' }, existing)
  await startDraft(input)
  expect(fake.requests('chat.create')[1]?.args[0]).toEqual(fake.requests('chat.create')[0]?.args[0])
  await snapshot()
  await startDraft(input)
  expect(fake.requests('workspace.create')).toHaveLength(1)
})

it.each(['oa/kernel-offline', 'oa/host-unknown', 'oa/hook-failed'])('drops a fresh route refused before creation (%s)', async (code) => {
  const { input, fake, drafts, id } = setup()
  fake.answer('workspace.create', () => { throw createBackendError({ code, message: 'blocked' }) })
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: 'blocked', mayExist: false })
  expect(drafts.record(id).attempt).toBeUndefined()
})

it('skips just the failed hook on explicit retry', async () => {
  const { input, fake } = setup(branch)
  const pluginId = brandString<PluginId>('fixture')
  fake.answer('chat.create', () => { throw createBackendError({ code: 'oa/hook-failed', pluginId, message: 'blocked' }) })
  expect(await startDraft(input)).toMatchObject({ kind: 'rejected', pluginId })
  fake.answer('chat.create', () => agent)
  expect(await startDraft({ ...input, skipHook: pluginId })).toMatchObject({ kind: 'created' })
  expect(fake.requests('chat.create').map(call => call.skippedHooks)).toEqual([[], [pluginId]])
})

it('does not send when the route cannot be stored, or files are unreadable', async () => {
  const { input, drafts, id, fake } = setup()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new DOMException('quota') })
  expect(await startDraft(input)).toMatchObject({ kind: 'storage' })
  expect(drafts.record(id)).toEqual({})
  const prepare = async () => { throw new Error('unreadable') }
  expect(await startDraft({ ...input, prepare })).toEqual({ kind: 'rejected', message: 'unreadable', mayExist: false })
  expect(fake.requests('workspace.create')).toHaveLength(0)
  expect(input.clear).not.toHaveBeenCalled()
  expect(drafts.busy(id)).toBe(false)
})

it.each(['same window', 'refresh', 'offline retry', 'upload failure'])('reuses a lost workspace request after %s', async (scenario) => {
  const { input, fake, cards, id, snapshot, workspaces } = setup()
  const sent = Promise.withResolvers<boolean>()
  const created = new Map<string | undefined, string>()
  fake.answer('workspace.create', (request) => {
    created.set(request.idempotencyKey, agent.id)
    sent.resolve(true)
    return new Promise<WorkspaceResult>(() => {})
  })
  const prepare = async () => ({ images: [{ ...image }], attachments: [{ ...file }] })
  const pending = startDraft({ ...input, prepare })
  await sent.promise
  fake.losePaseo()
  expect(await pending).toMatchObject({ kind: 'unknown' })
  expect(input.clear).not.toHaveBeenCalled()
  fake.restorePaseo()
  await snapshot(existing)
  expect(fake.watches('workspace.watch')).toHaveLength(1)
  const drafts = scenario === 'refresh' ? new DraftStore() : input.drafts
  drafts.keep(cards)
  const retry = { ...input, drafts, prepare }
  const attempt = drafts.record(id).attempt
  if (scenario === 'offline retry') {
    fake.answer('workspace.create', () => { throw createBackendError({ code: 'oa/kernel-offline', message: 'offline' }) })
    expect(await startDraft(retry)).toMatchObject({ kind: 'rejected', mayExist: false })
  }
  if (scenario === 'upload failure') {
    expect(await startDraft({ ...retry, prepare: async () => { throw new Error('upload') } })).toMatchObject({ kind: 'rejected' })
  }
  expect(drafts.record(id).attempt).toEqual(attempt)
  fake.answer('workspace.create', (request) => {
    if (!created.has(request.idempotencyKey)) created.set(request.idempotencyKey, 'duplicate')
    return success
  })
  expect(await startDraft(retry)).toEqual({ kind: 'created', agentId: agent.id })
  const calls = fake.requests('workspace.create')
  expect(calls.at(-1)?.args).toEqual(calls[0]?.args)
  expect(created.size).toBe(1)
  expect(workspaces.workspaceAt).toHaveBeenCalledOnce()
  expect(fake.requests('chat.create')).toHaveLength(0)
})

it.each(['text', 'image', 'attachment', 'setting', 'place'])('reselects after editing the %s following a timeout', async (change) => {
  const { input, fake, snapshot, drafts, id } = setup()
  fake.answer('workspace.create', () => { throw createBackendError({ code: 'DAEMON_REQUEST_TIMEOUT', message: 'timeout' }) })
  expect(await startDraft(input)).toEqual({ kind: 'unknown', message: 'timeout' })
  if (change === 'setting') drafts.choose(id, { ...input.defaults, providerOptions: { fast: true } })
  if (change === 'place') drafts.setPlace(id, branch)
  await snapshot(existing)
  await startDraft({
    ...input, text: change === 'text' ? text + '!' : text,
    prepare: async () => ({ images: change === 'image' ? [image] : [], attachments: change === 'attachment' ? [file] : [] }),
  })
  const request = fake.requests('chat.create')[0]?.args[0]
  expect(request?.workspaceId).toBe(change === 'place' ? branch.workspaceId : existing.id)
  expect(request?.idempotencyKey).not.toBe(fake.requests('workspace.create')[0]?.args[0].idempotencyKey)
})

const checkout = {
  isGit: true, cwd: project.path, repoRoot: project.path, isPaseoOwnedWorktree: false, mainRepoRoot: null, currentBranch: 'local',
  isDirty: false, baseRef: 'main', aheadBehind: null, aheadOfOrigin: null, behindOfOrigin: null, hasRemote: true, remoteUrl: null,
  defaultBaseRef: 'refs/remotes/origin/main', error: null, requestId: 'status',
} as const
const worktree = { kind: 'worktree', path: project.path } as const

it('replays a worktree request after disconnect and reload without a second conversation, directory or branch', async () => {
  const { fake, input, snapshot, id, workspaces, cards } = setup(worktree)
  await snapshot(existing)
  fake.answer('workspace.status', () => checkout)
  const sent = Promise.withResolvers<boolean>()
  const creations = new Map<string, { agentId: string; directory: string; branch: string }>()
  fake.answer('workspace.create', ({ source, idempotencyKey }) => {
    if (source.kind !== 'worktree' || !source.worktreeSlug || !idempotencyKey) throw new Error('Incomplete worktree request')
    if (creations.has(idempotencyKey)) return success
    creations.set(idempotencyKey, { agentId: agent.id, directory: source.worktreeSlug, branch: 'topic' })
    sent.resolve(true)
    return new Promise<WorkspaceResult>(() => {})
  })
  const pending = startDraft(input)
  await sent.promise
  fake.losePaseo()
  expect(await pending).toMatchObject({ kind: 'unknown' })
  fake.restorePaseo()
  const slug = 'oa-' + id.slice(6, 14)
  expect(slug).toMatch(/^oa-[a-f0-9]{8}$/u)
  await snapshot({ ...existing, worktreeSlug: slug, branch: 'topic', workspaceDirectory: '/created', projectId: 'changed' })
  fake.answer('workspace.status', () => ({ ...checkout, defaultBaseRef: 'refs/heads/changed' }))
  const drafts = new DraftStore()
  drafts.keep(cards)
  expect(await startDraft({ ...input, drafts })).toEqual({ kind: 'created', agentId: agent.id })
  const calls = fake.requests('workspace.create')
  expect(calls).toHaveLength(2)
  const request = {
    source: { kind: 'worktree', cwd: project.path, worktreeSlug: slug, projectId: 'project', action: 'branch-off', refName: checkout.defaultBaseRef },
    agent: { provider: 'test', cwd: project.path, initialPrompt: text, clientMessageId: id + ':initial-message' },
  }
  expect(calls[0]?.args).toEqual([{ ...request, idempotencyKey: draftCreationKey(id, request) }])
  expect(calls[1]?.args).toEqual(calls[0]?.args)
  expect([...creations.values()]).toEqual([{ agentId: agent.id, directory: slug, branch: 'topic' }])
  expect(fake.requests('workspace.status')).toHaveLength(1)
  expect(workspaces.projectIdAt).toHaveBeenCalledOnce()
  expect(fake.requests('chat.create')).toHaveLength(0)
})

it('waits for the first message and sends the selected change request without legacy fields or naming the branch', async () => {
  const base = { kind: 'change-request', forge: 'gitlab', head: 'topic', number: 5, projectPath: 'a/b', action: 'checkout' } as const
  const { fake, input, drafts, id } = setup({ ...worktree, base })
  fake.answer('workspace.status', () => checkout)
  drafts.setPlace(id, project)
  drafts.setPlace(id, { ...worktree, base })
  expect(fake.requests('workspace.create')).toHaveLength(0)
  await startDraft(input)
  const request = fake.requests('workspace.create')[0]?.args[0]
  expect(request?.source).toEqual({
    kind: 'worktree', cwd: project.path, worktreeSlug: 'oa-' + id.slice(6, 14), action: 'checkout', refName: 'topic',
    checkoutSource: { kind: 'change_request', projectPath: 'a/b', forge: 'gitlab', number: 5 },
  })
  expect(request).not.toHaveProperty('firstAgentContext')
  expect(fake.requests('workspace.status')).toHaveLength(1)
})

it('bases a fork on the source conversation’s current local branch and preserves the project subdirectory', async () => {
  const path = '/repo/sub'
  const place = { ...worktree, path }
  const { fake, input, id, drafts } = setup(place)
  drafts.open(id, place, { origin })
  fake.answer('agents.get', () => ({ agent: agentSnapshot({ id: origin.agentId, cwd: '/source' }), project: null }))
  fake.answer('workspace.status', () => ({ ...checkout, cwd: '/source', currentBranch: 'unpushed' }))
  await startDraft(input)
  expect(fake.requests('workspace.status')[0]?.args).toEqual(['/source'])
  expect(fake.requests('workspace.create')[0]?.args[0]).toMatchObject({
    agent: { cwd: path, attachments: [origin.attachment] }, source: { cwd: path, refName: 'refs/heads/unpushed' },
  })
})

it('does not start when checkout inspection fails', async () => {
  const { fake, input, id, drafts } = setup(worktree)
  fake.answer('workspace.status', () => ({ ...checkout, error: { code: 'UNKNOWN', message: 'cannot read checkout' } }))
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: 'cannot read checkout', mayExist: false })
  expect(drafts.record(id).attempt).toBeUndefined()
  expect(fake.requests('workspace.create')).toHaveLength(0)
  expect(input.clear).not.toHaveBeenCalled()
})

it('advances only on a received terminal provisioning failure and keeps the new key through reload and connection loss', async () => {
  const { input, drafts, id, fake, cards } = setup(worktree)
  fake.answer('workspace.status', () => checkout)
  fake.answer('workspace.create', () => failure('workspace', true))
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: '原话', mayExist: false })
  expect(drafts.record(id)).toEqual({ round: 1 })
  const reopened = new DraftStore()
  reopened.keep(cards)
  const retry = { ...input, drafts: reopened }
  fake.answer('workspace.create', () => { throw createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' }) })
  expect(await startDraft(retry)).toMatchObject({ kind: 'unknown' })
  expect(reopened.record(id).round).toBe(1)
  fake.answer('workspace.create', () => success)
  expect(await startDraft(retry)).toEqual({ kind: 'created', agentId: agent.id })
  const [first, next, last] = fake.requests('workspace.create').map(call => call.args[0])
  expect(first?.idempotencyKey).toMatch(new RegExp('^' + id + ':'))
  expect(next?.idempotencyKey).toBe(first?.idempotencyKey?.replace(id, id + '#1'))
  expect(last).toEqual(next)
  expect(reopened.record(id)).toEqual({ created: agent.id })
})

it('keeps an existing draft and explains that the fork source is missing', async () => {
  const { input, drafts, id, fake } = setup(worktree)
  drafts.open(id, worktree, { origin })
  fake.answer('agents.get', () => null)
  expect(await startDraft(input)).toEqual({ kind: 'rejected', mayExist: false, message: workspaceLocales.zh.missingSource })
  expect(drafts.record(id).origin).toEqual(origin)
  expect(fake.requests('workspace.create')).toHaveLength(0)
  expect(input.clear).not.toHaveBeenCalled()
})

const direct = { ...worktree, base: { kind: 'branch', ref: 'refs/heads/topic', name: 'topic', action: 'checkout' } } as const

it.each(['project', 'workspace'])('rechecks the branch before sending and offers the existing %s', async (kind) => {
  const { input, fake, snapshot, drafts, id } = setup(direct)
  fake.answer('workspace.status', () => ({ ...checkout, currentBranch: kind === 'project' ? 'topic' : 'main' }))
  await snapshot(existing, { ...existing, id: 'open', branch: kind === 'workspace' ? 'topic' : 'other',
    worktreeSlug: 'managed', workspaceDirectory: '/managed' })
  const alternative = kind === 'project' ? project : { kind, workspaceId: 'open', path: '/managed' }
  expect(await startDraft(input)).toEqual({ kind: 'rejected', message: workspaceLocales.zh.branchOccupied, mayExist: false, alternative })
  expect(fake.requests('workspace.create')).toHaveLength(0)
  expect(fake.requests('chat.create')).toHaveLength(0)
  expect(drafts.record(id).attempt).toBeUndefined()
  expect(input.clear).not.toHaveBeenCalled()
})

it('lets the host handle an external checkout and does not check again after losing the first response', async () => {
  const { input, fake, snapshot } = setup(direct)
  fake.answer('workspace.status', () => checkout)
  await snapshot(existing, { ...existing, id: 'manual', branch: 'topic', workspaceDirectory: '/manual' })
  fake.answer('workspace.create', () => { throw createBackendError({ code: 'DAEMON_CONNECTION_LOST', message: 'lost' }) })
  expect(await startDraft(input)).toMatchObject({ kind: 'unknown' })
  fake.answer('workspace.status', () => ({ ...checkout, currentBranch: 'topic' }))
  fake.answer('workspace.create', () => ({ ...success, workspace: { ...existing, branch: 'topic-1' } }))
  expect(await startDraft(input)).toMatchObject({ kind: 'created' })
  expect(fake.requests('workspace.status')).toHaveLength(1)
  const calls = fake.requests('workspace.create')
  expect(calls[1]?.args).toEqual(calls[0]?.args)
  expect(calls[0]?.args[0].source).toMatchObject({ action: 'checkout', refName: 'topic' })
})

it.each([worktree, { kind: 'none' }] as const)('reuses a provisioned $kind after editing, while identical retries keep the original key',
  async (place) => {
    const { fake, input, drafts, cards, id, snapshot } = setup(place)
    fake.answer('workspace.status', () => checkout)
    const built = { ...existing, id: 'built', workspaceDirectory: '/built' }
    fake.answer('workspace.create', () => ({ ...failure('agent', false), workspace: built }))
    expect(await startDraft(input)).toMatchObject({ kind: 'rejected', mayExist: false })
    expect(drafts.record(id).built).toEqual({ place, workspaceId: 'built', path: '/built' })
    await snapshot(built)
    const reopened = new DraftStore()
    reopened.keep(cards)
    const retry = { ...input, drafts: reopened }
    await startDraft(retry)
    const calls = fake.requests('workspace.create')
    expect(calls).toHaveLength(2)
    expect(calls[1]?.args).toEqual(calls[0]?.args)
    reopened.choose(id, { provider: 'another', modeId: 'plan' })
    expect(await startDraft(retry)).toEqual({ kind: 'created', agentId: agent.id })
    expect(fake.requests('workspace.create')).toHaveLength(2)
    expect(fake.requests('chat.create')[0]?.args[0]).toMatchObject({
      cwd: '/built', workspaceId: 'built', provider: 'another', modeId: 'plan', initialPrompt: text,
    })
    expect(reopened.record(id)).toEqual({ created: agent.id })
  })

it.each(['gone', 'project', 'base', 'action', 'unknown agent', 'prompt'])('does not reuse a provisioned worktree for %s', async (reason) => {
  const { fake, input, drafts, id, snapshot } = setup(direct)
  fake.answer('workspace.status', () => checkout)
  const stage = reason === 'prompt' ? 'prompt' : 'agent'
  fake.answer('workspace.create', () => failure(stage, reason === 'unknown agent' || reason === 'prompt'))
  await startDraft(input)
  if (reason !== 'gone') await snapshot(existing)
  if (reason === 'project') drafts.setPlace(id, { ...direct, path: '/another' })
  if (reason === 'base') drafts.setPlace(id, { ...direct, base: { ...direct.base, ref: 'refs/heads/new', name: 'new' } })
  if (reason === 'action') drafts.setPlace(id, { ...direct, base: { ...direct.base, action: 'branch-off' } })
  fake.answer('workspace.create', () => success)
  await startDraft({ ...input, text: 'edited' })
  expect(fake.requests('workspace.create')).toHaveLength(2)
  expect(fake.requests('chat.create')).toHaveLength(0)
})

it('hides credentials in launch, attachment, inspection and workspace failures without printing errors', async () => {
  const key = 'sk-TEST-NOT-A-KEY-123456'
  const reason = 'before ' + key + ' after'
  const expected = { kind: 'rejected', message: 'before •••• after' }
  const log = vi.spyOn(console, 'error')
  const warn = vi.spyOn(console, 'warn')
  const { input, fake, drafts, id } = setup(branch)
  fake.answer('chat.create', () => { throw createBackendError({ message: 'diagnostic', userMessage: reason }) })
  expect(await startDraft(input)).toMatchObject(expected)
  expect(await startDraft({ ...input, prepare: async () => { throw new Error(reason) } })).toMatchObject(expected)
  drafts.setPlace(id, worktree)
  fake.answer('workspace.status', () => ({ ...checkout, error: { code: 'UNKNOWN', message: reason } }))
  expect(await startDraft(input)).toMatchObject(expected)
  drafts.setPlace(id, { kind: 'none' })
  fake.answer('workspace.create', () => ({ ...failure('agent', true), error: reason }))
  expect(await startDraft(input)).toMatchObject(expected)
  expect(log).not.toHaveBeenCalled()
  expect(warn).not.toHaveBeenCalled()
})
