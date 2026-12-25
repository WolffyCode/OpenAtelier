import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentProvider, NativeSession } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { HostId, OperationId, SupplierId } from '@openatelier/agent-contracts/public'
import { expect, it, vi, type TestContext } from 'vitest'
import { toDshSessionId, toOaSessionId } from '../src/identity.ts'
import { arranged } from '../src/catalog.ts'
import * as builtin from '../src/index.ts'

const hostId = brandString<HostId>('local')
const proposedId = brandString<OaSessionId>('proposed')
const sessionId = brandString<SessionId>('actual')
const supplierId = brandString<SupplierId>('route')
const modelId = 'selected'
const resources = { carried: { pluginIds: [], mcpServerIds: [], instructions: false } }
const cwd = '/project'
const live = new AbortController().signal

async function setup(test: TestContext, reading = true) {
  const ctx = new Context()
  test.onTestFinished(() => ctx.fiber.dispose())
  const remove = vi.fn()
  const register = vi.fn((_source: AgentProvider) => remove)
  const selection = { provider: 'route', model: 'initial' }
  const permissions = { currentValue: 'default' }
  const baseline = vi.fn(() => Promise.resolve())
  const update = Promise.withResolvers<undefined>()
  const records = [{ sessionId, completedTurn: 5, manualUnread: false, readTurn: 3, failed: true }]
  const row = {
    sessionId, cwd, running: false, updatedAt: 7, agentAvailable: true,
    projections: { values: { modelSelection: { next: selection }, permissions, title: 'Test' } },
  }
  type Row = Omit<typeof row, 'projections'> & { projections?: typeof row.projections | undefined }
  const listed = vi.fn<() => Promise<{ items: Row[] }>>(() => Promise.resolve({ items: [row] }))
  const mode = vi.fn(({ preset }: { preset: string }) => { permissions.currentValue = preset })
  const model = vi.fn(({ model }: { model: string }) => { selection.model = model; return Promise.resolve() })
  const create = vi.fn(() => Promise.resolve({ sessionId }))
  const archive = vi.fn(() => Promise.resolve())
  const restore = vi.fn(() => Promise.resolve())
  const rename = vi.fn(() => Promise.resolve())
  const mark = vi.fn(() => Promise.resolve())
  const resolveAgent = vi.fn<() => Promise<{ agent: object } | { error: string }>>(() => Promise.resolve({ agent: {} }))
  const route = { id: 'route', name: 'Provider' }
  const models = vi.fn(() => Promise.resolve([{ id: 'selected', name: 'Model' }]))
  const workspace = { id: 'workspace', path: cwd }
  const archived: SessionId[] = []
  const control = vi.fn(async function* () { yield { type: 'baseline' } })
  ctx.provide('oaHostSource', { local: () => ({ id: hostId, name: 'local', isLocal: true, online: true }) })
  ctx.provide('oaProviderRegistry', { register })
  ctx.provide('llm', {
    listModels: models, listProviders: () => [route], resolveModelInfo: () => Promise.resolve({ context: { contextWindow: 1000 } }),
  })
  ctx.provide('agentDefaultModel', { currentSelection: () => selection })
  const presets = { options: [{ value: 'strict', name: 'Strict', description: 'Policy' }, { value: 'open', name: 'Open' }], defaultPreset: 'strict' }
  ctx.provide('permissionPresets', {
    catalog: () => presets,
    setPreset: mode,
  })
  ctx.provide('workspaceRegistry', { list: () => [workspace], archivedSessionIds: archived })
  ctx.provide('workspaceController', { follow: control, archiveSession: archive, unarchiveSession: restore })
  ctx.provide('sessionPersistence', {})
  ctx.provide('sessionController', { control, list: listed, create, rename, resolveAgent, selectModel: model })
  if (reading) ctx.provide('sessionStatus', {
    mark,
    async *follow(signal: AbortSignal) {
      const aborted = new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
      await baseline()
      yield { type: 'baseline', items: records }
      await Promise.race([update.promise, aborted])
      yield { type: 'changed', state: records[0] }
      await aborted
    },
  })
  const fiber = await ctx.plugin(builtin)
  const provider = register.mock.calls[0]![0]
  const input = { hostId, agentId: provider.agentIds[0]!, cwd, operationId: brandString<OperationId>('create') }
  return { presets, baseline, update, fiber, provider, remove, input, row, workspace, archived, selection, control, models, mode,
    model, listed, resolveAgent, records, mark, archive, restore, rename, create }
}

it('preserves arbitrary Host Session ids in both directions', () => {
  expect(toDshSessionId(proposedId)).toBe('proposed')
  expect(toOaSessionId(sessionId)).toBe('actual')
})

it('uses the assigned Workspace, the real Session identity and leaves default knobs untouched', async (test) => {
  const { provider, input, create, model, mode, workspace, remove, fiber, mark } = await setup(test)
  const session = await provider.create({ input, proposedId, resources }, live)
  expect(session.claimedId).toBe(sessionId)
  await provider.mutate(session.native, { kind: 'mark-read' }, live)
  expect(mark).toHaveBeenCalledWith(sessionId, { type: 'read', throughTurn: 0 })
  expect(create).toHaveBeenCalledWith({ sessionId: proposedId, workspaceId: workspace.id })
  expect(await provider.configure!(session.native, input, live)).toEqual(session)
  expect(model).not.toHaveBeenCalled()
  expect(mode).not.toHaveBeenCalled()
  expect(provider.channel).toBeUndefined()
  workspace.path = '/different'
  await provider.create({ input, proposedId, resources }, live)
  expect(create).toHaveBeenLastCalledWith({ sessionId: proposedId, cwd })
  await fiber.dispose()
  expect(remove).toHaveBeenCalledOnce()
})

it('resumes only the missing choice after a partially successful setup', async (test) => {
  const { input, provider, model, mode } = await setup(test)
  const { native } = await provider.create({ input, proposedId, resources }, live)
  mode.mockImplementationOnce(() => { throw new Error('unavailable') })
  const request = { ...input, supplierId, modelId, modeId: 'strict' }
  await expect(provider.configure!(native, request, live)).rejects.toThrow('unavailable')
  expect(await provider.configure!(native, request, live)).toMatchObject({ modelId, modeId: 'strict' })
  await provider.configure!(native, request, live)
  expect(model).toHaveBeenCalledExactlyOnceWith({ sessionId, provider: 'route', model: 'selected' })
  expect(mode).toHaveBeenCalledTimes(2)
})

it('reports absent model choices and failed activation without claiming setup succeeded', async (test) => {
  const { input, provider, resolveAgent, listed } = await setup(test)
  const { native } = await provider.create({ input, proposedId, resources }, live)
  resolveAgent.mockResolvedValueOnce({ error: 'cold' })
  await expect(provider.configure!(native, { ...input, supplierId, modelId }, live)).rejects.toMatchObject({ code: 'offline' })
  await expect(provider.configure!(native, { ...input, supplierId, modelId: 'missing' }, live)).rejects.toMatchObject({ code: 'invalid' })
  listed.mockResolvedValueOnce({ items: [] })
  await expect(provider.configure!(native, input, live)).rejects.toMatchObject({ code: 'not-found' })
})

it('updates credentials and catalog choices on refresh without claiming CLI login', async (test) => {
  const { provider, models, selection } = await setup(test)
  const abort = new AbortController()
  const reader = provider.catalog({ hostId }, abort.signal)[Symbol.asyncIterator]()
  models.mockResolvedValueOnce([])
  expect((await reader.next()).value).toMatchObject({ entries: [{ availability: 'disabled', login: 'not-applicable', suppliers: [{ problem: 'key-missing' }] }] })
  selection.model = 'selected'
  await provider.refresh({ hostId }, live)
  expect((await reader.next()).value).toMatchObject({ entries: [{ availability: 'ready', defaults: { supplierId, modeId: 'strict' }, suppliers: [{ defaultModelId: modelId }] }] })
  models.mockRejectedValueOnce(new Error('unavailable'))
  await provider.refresh({ hostId }, live)
  expect((await reader.next()).value).toMatchObject({ entries: [{ availability: 'disabled', suppliers: [{ status: 'unavailable', models: [] }] }] })
  models.mockRejectedValueOnce('private')
  await provider.refresh({ hostId }, live)
  expect((await reader.next()).value).toMatchObject({ entries: [{ availability: 'disabled', suppliers: [{ status: 'unavailable', models: [] }] }] })
  abort.abort()
  await expect(reader.next()).rejects.toMatchObject({ name: 'AbortError' })
})

it('marks only the observed completion and never stops active work to archive', async (test) => {
  const { provider, mark, archive, rename, restore, records, archived } = await setup(test)
  const stream = provider.sessions(live)[Symbol.asyncIterator]()
  let row: NativeSession | undefined
  for (let count = 0; count < 5; count++) {
    const frame = await stream.next()
    if (!frame.done && frame.value.kind === 'baseline') row = frame.value.entries[0]
    if (row?.unread) break
  }
  expect(row).toMatchObject({ status: 'error', unread: true })
  const native = row!.native
  records[0] = { ...records[0]!, completedTurn: 6 }
  await provider.mutate(native, { kind: 'mark-read' }, live)
  expect(mark).toHaveBeenCalledWith(sessionId, { type: 'read', throughTurn: 5 })
  await provider.mutate(native, { kind: 'rename', title: 'New' }, live)
  expect(rename).toHaveBeenCalledWith({ sessionId, title: 'New' })
  archive.mockRejectedValueOnce(Object.assign(new Error('active'), { code: 'workspace/session-active' }))
  await expect(provider.mutate(native, { kind: 'archive' }, live)).rejects.toMatchObject({ code: 'busy' })
  await provider.mutate(native, { kind: 'archive' }, live)
  expect(archive).toHaveBeenLastCalledWith({ sessionId })
  archived.push(sessionId)
  expect((await stream.next()).value).toMatchObject({ entries: [{ archived: true }] })
  await provider.mutate(native, { kind: 'unarchive' }, live)
  expect(restore).toHaveBeenCalledWith({ sessionId })
  await stream.return?.()
})

it('omits reading capability without a status service and propagates stream failure', async (test) => {
  const { provider, row, input, control } = await setup(test, false)
  row.running = true
  row.agentAvailable = false
  const session = await provider.create({ input, proposedId, resources }, live)
  expect(session.actions).not.toContain('mark-read')
  expect(session.status).toBe('running')
  await expect(provider.mutate(session.native, { kind: 'mark-read' }, live)).rejects.toMatchObject({ code: 'unsupported' })
  control.mockImplementationOnce(async function* () { throw new Error('detached') })
  const reader = provider.sessions(live)[Symbol.asyncIterator]()
  await expect(reader.next()).rejects.toThrow('detached')
})

it('waits for reading status before publishing and does not acknowledge unseen turns', async (test) => {
  const { provider, baseline, listed, update, records, mark, input } = await setup(test)
  const ready = Promise.withResolvers<undefined>()
  baseline.mockReturnValueOnce(ready.promise)
  const stream = provider.sessions(live)[Symbol.asyncIterator]()
  const first = stream.next()
  await new Promise(resolve => setImmediate(resolve))
  expect(listed).not.toHaveBeenCalled()
  ready.resolve(undefined)
  expect((await first).value).toMatchObject({ entries: [{ unread: true, status: 'error' }] })
  records[0] = { ...records[0]!, failed: false, completedTurn: 6 }
  update.resolve(undefined)
  await new Promise(resolve => setImmediate(resolve))
  const { native } = await provider.create({ proposedId, input, resources }, live)
  await provider.mutate(native, { kind: 'mark-read' }, live)
  expect(mark).toHaveBeenLastCalledWith(sessionId, { type: 'read', throughTurn: 5 })
  expect((await stream.next()).value).toMatchObject({ entries: [{ status: 'idle' }] })
  await provider.mutate(native, { kind: 'mark-read' }, live)
  expect(mark).toHaveBeenLastCalledWith(sessionId, { type: 'read', throughTurn: 6 })
  await stream.return?.()
})

it('filters secondary Sessions and projects a cold history without optional projections', async (test) => {
  const { provider, listed, row, archive, mark, input, model, mode } = await setup(test)
  const items = [{ ...row, projections: undefined, formatStatus: 'migration-required' },
    { ...row, cwd: '' }, { ...row, parentSessionId: sessionId }, { ...row, origin: 'subagent' }, { ...row, origin: 'side' }]
  listed.mockResolvedValueOnce({ items })
  const stream = provider.sessions(live)[Symbol.asyncIterator]()
  const first = await stream.next()
  expect(first.value).toMatchObject({ entries: [{ recovery: 'history-only' }] })
  await stream.return?.()
  listed.mockResolvedValueOnce({ items })
  const session = await provider.create({ input, proposedId, resources }, live)
  expect(session).toMatchObject({ title: '', recovery: 'history-only', unread: true })
  expect(session).not.toHaveProperty('modelId')
  expect(session).not.toHaveProperty('modeId')
  await provider.mutate(session.native, { kind: 'mark-read' }, live)
  expect(mark).toHaveBeenCalledWith(sessionId, { type: 'read', throughTurn: 5 })
  await provider.configure!(session.native, { ...input, supplierId, modelId }, live)
  expect(model).toHaveBeenCalledOnce()
  expect(mode).not.toHaveBeenCalled()
  archive.mockRejectedValueOnce(new Error('unavailable'))
  await expect(provider.mutate(session.native, { kind: 'archive' }, live)).rejects.toThrow('unavailable')
})

it('does not invent a default mode or override a provider description', async (test) => {
  const { provider, presets, models } = await setup(test)
  presets.defaultPreset = 'gone'
  const selected = { id: 'selected', name: 'Model', description: 'Quick' }
  models.mockResolvedValueOnce([selected])
  const stream = provider.catalog({ hostId }, live)[Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({ entries: [{
    defaults: {}, modes: [{ description: 'Policy' }, { description: '' }], suppliers: [{ models: [{ description: 'Quick' }] }],
  }] })
  await stream.return?.()
})

it('lists the providers in the order of the user, says which are not offered, and starts on the chosen one', () => {
  const entry = (id: string) => ({ id: id as SupplierId, label: id, official: false, status: 'ready' as const, models: [] })
  const providers = [{ id: 'second' }, { id: 'off', enabled: false }]
  expect(arranged([entry('new'), entry('off'), entry('second')], { providers, defaultProvider: undefined }).map(({ id, unlisted }) => [id, unlisted])).toEqual([
    ['second', undefined], ['off', true], ['new', undefined],
  ])
})
