import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  ItemId, TurnId, AgentEntry, AgentId, ConversationFrame, Cursor, HostId, MessageId, OperationId, PublicUpdate, RequestId, Row,
} from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { NativeId, NativeSession } from '@openatelier/agent-contracts/host'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { applyFrame, bind } from '../src/bindings.ts'
import { failure } from '../src/failures.ts'
import { Changes } from '../src/subscriptions.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { Catalog, Index, Conversations } from '../src/remote.ts'
import { hostId, provider, query, prompt, roster } from './provider.ts'
import { carriesNothing, memoryExtensions } from './support/extensions.ts'

let root: string
let path: string
let store: IndexStore
let host: DirectoryHost
let ctx: Context
let catalog: Catalog
let index: Index
let chat: Conversations
let fake: ReturnType<typeof provider>
let remove: () => void
const live = new AbortController().signal
const requestId = brandString<RequestId>('request')
const answer = { kind: 'permission', optionId: 'once' } as const
const report = vi.fn()
const isConnected = (agent: AgentEntry) => agent.availability !== 'not-connected'
/** The offered agents that a registered provider serves. */
const listed = async (asked: typeof query) => (await catalog.list(asked, live)).filter(isConnected)

beforeEach(async (context) => {
  root = isolation(context).env.OA_DATA_ROOT
  path = join(root, 'oa/contract/index.json')
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  ctx = new Context()
  catalog = new Catalog(ctx, host)
  index = new Index(ctx, host)
  chat = new Conversations(ctx, host)
  fake = provider()
  remove = host.register(fake.adapter)
})
afterEach(async () => {
  await host.close()
  await ctx.fiber.dispose()
  report.mockClear()
})

it('persists a single empty creation before publishing and reuses only the same operation', async () => {
  const { input, adapter, channel } = fake
  const [first, duplicate] = await Promise.all([chat.create(input, live), chat.create(input, live)])
  expect(first).toEqual(duplicate)
  expect(await chat.create(input, live)).toEqual(first)
  expect(adapter.create).toHaveBeenCalledOnce()
  expect(channel.send).not.toHaveBeenCalled()
  expect(readFileSync(path, 'utf8')).toContain(first.id)
  expect(statSync(path).mode & 0o777).toBe(0o600)
  expect(statSync(join(root, 'oa/contract')).mode & 0o777).toBe(0o700)
  await expect(chat.create({ ...input, cwd: '/other' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  const second = await chat.create({ ...input, operationId: brandString<OperationId>('other') }, live)
  expect(first.id).not.toEqual(second.id)
  expect(await index.list(query, live)).toHaveLength(2)
  expect(await index.list({ ...query, query: 'AGENT-DIRECTORY' }, live)).toHaveLength(2)
  expect(await index.list({ ...query, query: 'missing' }, live)).toEqual([])
  expect(await index.list({ ...query, archived: true }, live)).toEqual([])
  expect(await index.list({ ...query, agentId: brandString<AgentId>('other') }, live)).toEqual([])
})

it('shares one provider subscription and removes only the final reader', async () => {
  const first = new AbortController()
  const second = new AbortController()
  const a = catalog.follow(query, first.signal)[Symbol.asyncIterator]()
  const b = catalog.follow(query, second.signal)[Symbol.asyncIterator]()
  const baselines = await Promise.all([a.next(), b.next()])
  expect(baselines[0]).toEqual(baselines[1])
  const baseline: unknown = baselines[0]?.value
  expect(baseline).toHaveProperty('entries.0', expect.objectContaining({ id: fake.entry.id, availability: 'loading' }))
  await Promise.all([a.next(), b.next()])
  expect(fake.adapter.catalog).toHaveBeenCalledOnce()
  first.abort()
  expect((await a.next()).done).toBe(true)
  expect(fake.catalog.size).toBe(1)
  fake.catalog.push({ kind: 'upsert', entry: { ...fake.entry, version: '2' } })
  expect((await b.next()).value).toMatchObject({ kind: 'upsert', entry: { version: '2' } })
  fake.catalog.push({ kind: 'remove', key: fake.entry.id })
  expect((await b.next()).value).toMatchObject({ kind: 'upsert', entry: { availability: 'not-connected', capabilities: [] } })
  second.abort()
  expect((await b.next()).done).toBe(true)
  await vi.waitFor(() => { expect(fake.catalog.size).toBe(0) })
})

it('rejects duplicate registrations and keeps delayed disposal from removing the next generation', async () => {
  const other = provider('local')
  expect(() => host.register(fake.adapter)).toThrow('Conflicting')
  expect(() => host.register({ ...other.adapter, agentIds: fake.adapter.agentIds })).toThrow('Conflicting')
  expect(() => host.register({ ...other.adapter, agentIds: [other.entry.id, other.entry.id] })).toThrow('Conflicting')
  const extra = brandString<AgentId>('extra')
  host.register({ ...other.adapter, agentIds: [other.entry.id, extra],
    catalog: (_query, signal) => other.catalog.read(signal, { kind: 'baseline', entries: [other.entry, { ...other.entry, id: extra }] }),
  })
  expect(await listed(query)).toHaveLength(3)
  const ref = await chat.create(fake.input, live)
  remove()
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/offline' })
  expect(await index.list(query, live)).toMatchObject([{ reachable: false, archived: false }])
  host.register(fake.adapter)
  remove()
  await catalog.refresh(query, live)
  expect(fake.adapter.refresh).toHaveBeenCalledOnce()
  expect(other.adapter.refresh).toHaveBeenCalledOnce()
})

it('routes metadata to the provider of a Session', async () => {
  const ref = await chat.create(fake.input, live)
  await index.rename(ref, 'renamed', live)
  await index.archive(ref, live)
  await index.unarchive(ref, live)
  await index.markRead(ref, live)
  expect(fake.adapter.mutate.mock.calls.map(call => call[1].kind)).toEqual(['rename', 'archive', 'unarchive', 'mark-read'])
  await expect(index.rename(ref, ' ', live)).rejects.toMatchObject({ code: 'oa/invalid' })
})

it('keeps accepted writes after caller cancellation, freezes admission and drains once', async () => {
  const controller = new AbortController()
  const created = Promise.withResolvers<NativeSession>()
  fake.adapter.create.mockReturnValue(created.promise)
  const opening = chat.create(fake.input, controller.signal)
  await vi.waitFor(() => { expect(fake.adapter.create).toHaveBeenCalledOnce() })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  await expect(chat.create({ ...fake.input, cwd: '/different' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  controller.abort()
  await expect(opening).rejects.toMatchObject({ code: 'oa/cancelled' })
  expect(await host.operations.inspect()).toBe('active')
  const drain = host.operations.freeze(live)
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/busy' })
  expect(await host.operations.stop()).toMatchObject({ kind: 'pending' })
  created.resolve(fake.session(id))
  await drain
  expect(await host.operations.inspect()).toBe('idle')
  host.operations.thaw()
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
  expect(await host.operations.stop()).toEqual({ kind: 'stopped' })
})

it('retains an unconfirmed delivery across restart without storing text or replacing the message id', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce(new Error('connection lost'))
  const receipt = await chat.send(ref, prompt, live)
  expect(receipt.status).toBe('unknown')
  expect(readFileSync(path, 'utf8')).not.toContain('secret-prompt')
  expect(readFileSync(path + '.previous', 'utf8')).not.toContain('secret-prompt')
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  host.register(fake.adapter)
  const other = { ...prompt, operationId: brandString<OperationId>('other') }
  await expect(host.send(ref, other, live)).rejects.toMatchObject({ code: 'oa/busy' })
  expect(await host.send(ref, prompt, live)).toEqual({ ...receipt, status: 'accepted' })
  await expect(host.send(ref, { ...prompt, prompt: [{ type: 'text', text: 'changed' }] }, live))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  expect(fake.channel.send.mock.calls.map(call => call[2])).toEqual([receipt.messageId, receipt.messageId])
})

it('stops before dispatch on invalid paths, unavailable choices, bad targets and wrong Host', async () => {
  for (const input of [
    { ...fake.input, cwd: 'relative' }, { ...fake.input, cwd: '/a/../b' },
    { ...fake.input, modeId: 'plan' }, { ...fake.input, modelId: 'missing' },
    { ...fake.input, personaId: 'nobody' }, { ...fake.input, fallbackModelIds: ['selected'] },
  ]) await expect(chat.create(input, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  await expect(catalog.list({ hostId: brandString<HostId>('wrong') }, live)).rejects.toMatchObject({ code: 'oa/not-found' })
  await expect(chat.cancel({ hostId, id: brandString<OaSessionId>('missing') }, live)).rejects.toMatchObject({ code: 'oa/not-found' })
  await expect(chat.create(fake.input, AbortSignal.abort())).rejects.toMatchObject({ code: 'oa/cancelled' })
  expect(fake.adapter.create).not.toHaveBeenCalled()
  expect(fake.channel.cancel).not.toHaveBeenCalled()
})

it('delivers once, projects failures and sends cancellation to the selected channel', async () => {
  const ref = await chat.create(fake.input, live)
  const receipt = await chat.send(ref, prompt, live)
  expect(receipt.status).toBe('accepted')
  expect(await chat.send(ref, prompt, live)).toEqual(receipt)
  fake.channel.respond.mockRejectedValueOnce({ code: 'stale', message: 'do not expose' })
  await expect(chat.respond(ref, requestId, answer, live)).rejects.toMatchObject({ code: 'oa/stale', details: { retryable: false } })
  fake.channel.respond.mockResolvedValueOnce({})
  expect(await chat.respond(ref, requestId, answer, live)).toEqual({})
  await chat.cancel(ref, live)
  expect(fake.channel.cancel).toHaveBeenCalledOnce()
  const reading = chat.remoteExportFollow(ref, {}, live)[Symbol.asyncIterator]()
  const first = reading.next()
  await vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
  fake.conversation.push({ cursor: brandString<Cursor>('one'), kind: 'pending', requests: [] })
  expect((await first).value).toMatchObject({ kind: 'pending' })
  const wrong = { operationId: prompt.operationId, messageId: brandString<MessageId>('wrong'), status: 'accepted' } as const
  fake.channel.send.mockResolvedValueOnce(wrong)
  await expect(chat.send(ref, { ...prompt, operationId: brandString<OperationId>('other') }, live))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  remove()
  await expect(reading.next()).rejects.toMatchObject({ code: 'oa/offline' })
})

it('rejects concurrent writers and preserves corrupted snapshots', async () => {
  await expect(IndexStore.open(root, hostId, 50)).rejects.toThrow('writer lock')
  await host.close()
  for (const content of ['{', '{"formatVersion":2}']) {
    writeFileSync(path, content, { mode: 0o600 })
    await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
    expect(readFileSync(path, 'utf8')).toBe(content)
    expect(existsSync(path + '.lock')).toBe(false)
  }
})

it('opens an index an earlier Host kept more in, and leaves that out', async () => {
  const ref = await chat.create(fake.input, live)
  await host.close()
  const kept = JSON.parse(readFileSync(path, 'utf8')) as object
  writeFileSync(path, JSON.stringify({ ...kept, trusted: ['/work'], trustedLayers: [{ directory: '/work', agentId: 'remote', layers: [] }] }), { mode: 0o600 })
  const opened = await IndexStore.open(root, hostId)
  try {
    expect(opened.state.bindings.map(({ id }) => id)).toEqual([ref.id])
    expect(opened.state).not.toHaveProperty('trusted')
  } finally { await opened.close() }
})

it('merges a pre-receipt snapshot, rejects stale updates and shares the last reader', async () => {
  const opening = Promise.withResolvers<NativeSession>()
  fake.adapter.create.mockReturnValue(opening.promise)
  const reader = new AbortController()
  const first = index.follow(query, reader.signal)[Symbol.asyncIterator]()
  const second = index.follow(query, reader.signal)[Symbol.asyncIterator]()
  expect((await first.next()).value).toEqual({ kind: 'baseline', entries: [] })
  await second.next()
  expect(fake.adapter.sessions).toHaveBeenCalledOnce()
  const create = chat.create(fake.input, live)
  await vi.waitFor(() => { expect(fake.adapter.create).toHaveBeenCalledOnce() })
  const proposed = fake.adapter.create.mock.calls[0]![0].proposedId
  const session = { ...fake.session('server-id'), title: 'Example', claimedId: proposed, modelId: 'selected', modeId: 'selected' }
  fake.sessions.push({ kind: 'baseline', entries: [session] })
  const upsert: unknown = (await first.next()).value
  expect(upsert).toMatchObject({ kind: 'upsert', entry: { ref: { id: proposed }, modelId: 'selected', modeId: 'selected' } })
  expect(JSON.stringify(upsert)).not.toContain('server-id')
  opening.reject(new Error('lost reply'))
  expect(await create).toEqual({ hostId, id: proposed })
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id: proposed })
  fake.sessions.push({ kind: 'upsert', entry: { ...session, updatedAt: 3, title: 'Old' } })
  fake.sessions.push({ kind: 'upsert', entry: { ...session, updatedAt: 15, lastPromptAt: 12, title: 'New' } })
  expect((await first.next()).value).toMatchObject({ entry: { title: 'New', lastPromptAt: 12 } })
  await second.return?.()
  expect(fake.sessions.size).toBe(1)
  fake.sessions.push({ kind: 'remove', key: session.native })
  expect((await first.next()).value).toMatchObject({ kind: 'remove', key: { id: proposed } })
  expect(await index.list(query, live)).toEqual([])
  reader.abort()
  await vi.waitFor(() => { expect(fake.sessions.size).toBe(0) })
})

it('reconciles a previously lost create from metadata, never by title or recency', async () => {
  fake.adapter.create.mockRejectedValueOnce(new Error('lost after commit'))
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  const other = fake.session('not-the-same')
  const actual = { ...fake.session('actual'), claimedId: id }
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [other, actual] }))
  expect(await index.list(query, live)).toHaveLength(2)
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
  expect(fake.adapter.create).toHaveBeenCalledOnce()
})

it('recovers a send from a user timeline item without dispatching again', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  const receipt = await chat.send(ref, prompt, live)
  const row = {
    id: brandString<ItemId>('item'), turn: brandString<TurnId>('turn'), order: 1,
    item: { kind: 'update', update: {
      sessionUpdate: 'user_message_chunk', messageId: receipt.messageId, content: { type: 'text', text: 'hello' },
    } },
  } as const
  const cursor = brandString<Cursor>('cursor')
  const reading = chat.follow(ref, cursor, live)[Symbol.asyncIterator]()
  const baseline = reading.next()
  fake.conversation.push({ kind: 'baseline', cursor, page: { state: {}, rows: [row], pending: [], hasEarlier: false } })
  expect((await baseline).value).toMatchObject({ kind: 'baseline' })
  expect(await chat.send(ref, prompt, live)).toMatchObject({ status: 'accepted' })
  fake.conversation.push({ kind: 'upsert', cursor, row })
  expect((await reading.next()).value).toMatchObject({ kind: 'upsert' })
  expect(await chat.send(ref, prompt, live)).toMatchObject({ status: 'accepted' })
  expect(fake.channel.send).toHaveBeenCalledOnce()
  remove()
})

it('preserves the old generation and reports an invalid provider baseline', async () => {
  const ref = await chat.create(fake.input, live)
  const before = readFileSync(path, 'utf8')
  const conflict = { ...fake.session('forged'), claimedId: ref.id }
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [conflict] }))
  const reader = new AbortController()
  const stream = index.follow(query, reader.signal)[Symbol.asyncIterator]()
  await stream.next()
  await vi.waitFor(() => { expect(report).toHaveBeenCalledOnce() })
  expect(readFileSync(path, 'utf8')).toBe(before)
  expect(await index.list(query, live)).toMatchObject([{ ref, reachable: false }])
  reader.abort()
})

it('leaves out a session whose identifier the index cannot store and keeps the rest of the source online', async () => {
  const { adapter } = fake
  const kept = { ...fake.session('kept'), claimedId: brandString<OaSessionId>('kept-session') }
  const padded = { ...fake.session(' padded '), claimedId: brandString<OaSessionId>('padded-session') }
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [padded, kept] }))
  const reader = new AbortController()
  const stream = index.follow(query, reader.signal)[Symbol.asyncIterator]()
  await stream.next()
  await vi.waitFor(() => { expect(report).toHaveBeenCalledOnce() })
  expect(report).toHaveBeenCalledWith({ provider: adapter.key, operation: 'sessions', category: 'unstorable-id' })
  expect(await index.list(query, live)).toMatchObject([{ ref: { id: kept.claimedId }, reachable: true }])
  expect(readFileSync(path, 'utf8')).not.toContain('padded')
  expect(await store.update(state => applyFrame(state, adapter, { kind: 'upsert', entry: padded }))).toBe(1)
  const spaced = { ...kept, claimedId: brandString<OaSessionId>(' x') }
  expect(await store.update(state => applyFrame(state, adapter, { kind: 'upsert', entry: spaced }))).toBe(1)
  expect(readFileSync(path, 'utf8')).not.toContain('padded')
  reader.abort()
})

it('waits for each catalog baseline but isolates a failed source and its stale disposer', async () => {
  const local = provider('local')
  const start = Promise.withResolvers<undefined>()
  local.adapter.catalog.mockImplementation(async function* (_query, signal) {
    await start.promise
    yield* local.catalog.read(signal, { kind: 'baseline', entries: [local.entry] })
  })
  host.register(local.adapter)
  const listing = catalog.list({ hostId }, live)
  await vi.waitFor(() => { expect(fake.catalog.size).toBe(1) })
  await new Promise<void>((resolve) => { setImmediate(resolve) })
  start.resolve(undefined)
  expect((await listing).filter(isConnected).map(row => row.id)).toEqual([fake.entry.id, local.entry.id])
  fake.adapter.catalog.mockImplementationOnce(() => { throw new Error('offline') })
  expect(await listed(query)).toMatchObject([{ id: fake.entry.id, availability: 'unreachable', capabilities: [] }, local.entry])
  expect(report).toHaveBeenCalledOnce()
  expect(await chat.create(local.input, live)).toMatchObject({ hostId })
})

it('waits for the agent asked about until it is known in the directory', async () => {
  const known = Promise.withResolvers<undefined>()
  const persona = { id: 'writer', label: 'Writer', description: '' }
  fake.adapter.catalog.mockImplementation(async function* (_query, signal) {
    yield { kind: 'baseline', entries: [{ ...fake.entry, availability: 'loading' }] }
    await known.promise
    yield* fake.catalog.read(signal, { kind: 'baseline', entries: [{ ...fake.entry, personas: [persona] }] })
  })
  const asked = { hostId, cwd: '/unread' }
  expect(await listed(asked)).toMatchObject([{ availability: 'loading' }])
  const listing = catalog.list({ ...asked, agentId: fake.entry.id }, live)
  known.resolve(undefined)
  expect((await listing).filter(isConnected)).toMatchObject([{ availability: 'ready', personas: [persona] }])
})

it('signals removal and reactivation on an existing subscription', async () => {
  const reader = catalog.follow(query, live)[Symbol.asyncIterator]()
  await reader.next()
  await reader.next()
  remove()
  expect((await reader.next()).value).toMatchObject({ entry: { label: 'Agent remote', availability: 'not-connected', capabilities: [] } })
  host.register(fake.adapter)
  expect((await reader.next()).value).toMatchObject({ entry: { availability: 'loading' } })
  expect((await reader.next()).value).toMatchObject({ entry: { availability: 'ready' } })
  await reader.return?.()
})

it('rejects foreign and duplicate agent frames without publishing partial state', async () => {
  for (const frame of [
    { kind: 'baseline', entries: [fake.entry, fake.entry] },
    { kind: 'remove', key: brandString<AgentId>('foreign') },
  ] as const) {
    fake.adapter.catalog.mockImplementationOnce((_query, signal) => fake.catalog.read(signal, frame))
    expect(await listed(query)).toMatchObject([{ availability: 'unreachable', capabilities: [] }])
  }
  expect(report).toHaveBeenCalledTimes(2)
  expect(() => host.register({ ...fake.adapter, agentIds: [] })).toThrow('Invalid')
})

it('validates input and creation capabilities before provider dispatch', async () => {
  await expect(chat.create({ ...fake.input, agentId: brandString<AgentId>('absent') }, live))
    .rejects.toMatchObject({ code: 'oa/not-found' })
  await expect(chat.create({ ...fake.input, operationId: brandString<OperationId>(' ') }, live))
    .rejects.toMatchObject({ code: 'oa/invalid' })
  await expect(catalog.list(query, AbortSignal.abort())).rejects.toMatchObject({ code: 'oa/cancelled' })
  for (const [patch, code] of [
    [{ availability: 'disabled' }, 'oa/offline'],
    [{ availability: 'not-installed' }, 'oa/not-installed'],
    [{ capabilities: [] }, 'oa/unsupported'],
  ] as const) {
    fake.adapter.catalog.mockImplementationOnce((_query, signal) =>
      fake.catalog.read(signal, { kind: 'baseline', entries: [{ ...fake.entry, ...patch }] }))
    await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code })
  }
  expect(fake.adapter.create).not.toHaveBeenCalled()
  const ref = await chat.create(fake.input, live)
  await expect(chat.send(ref, { ...prompt, prompt: [] }, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  await expect(chat.respond(ref, brandString<RequestId>(''), answer, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  expect(fake.channel.send).not.toHaveBeenCalled()
  expect(fake.channel.respond).not.toHaveBeenCalled()
})

it('projects provider failures without exposing private messages', async () => {
  const secret = { code: 'busy', message: 'credential' }
  const ref = await chat.create(fake.input, live)
  fake.adapter.refresh.mockRejectedValueOnce(secret)
  fake.adapter.mutate.mockRejectedValueOnce(secret)
  fake.channel.cancel.mockRejectedValueOnce(secret)
  fake.channel.send.mockRejectedValueOnce({ code: 'invalid' })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  fake.channel.follow.mockImplementationOnce(() => { throw secret })
  fake.adapter.create.mockRejectedValueOnce(secret)
  for (const call of [
    () => catalog.refresh(query, live),
    () => index.archive(ref, live),
    () => chat.cancel(ref, live),
    () => chat.follow(ref, undefined, live)[Symbol.asyncIterator]().next(),
    () => chat.create({ ...fake.input, operationId: brandString<OperationId>('new') }, live),
  ]) await expect(call()).rejects.toMatchObject({
    code: 'oa/busy', details: { code: 'busy', retryable: true, message: 'Work is still in progress' },
  })
})

it('declines late creation and send receipts after the registration is revoked', async () => {
  const ref = await chat.create(fake.input, live)
  const gate = Promise.withResolvers<undefined>()
  fake.channel.send.mockImplementationOnce(async (_native, input, messageId) => {
    await gate.promise
    return { messageId, operationId: input.operationId, status: 'accepted' }
  })
  fake.adapter.create.mockImplementationOnce(async (request) => {
    await gate.promise
    return fake.session(request.proposedId)
  })
  const create = chat.create({ ...fake.input, operationId: brandString<OperationId>('delayed') }, live)
  const send = chat.send(ref, prompt, live)
  await vi.waitFor(() => {
    expect(fake.adapter.create).toHaveBeenCalledTimes(2)
    expect(fake.channel.send).toHaveBeenCalledOnce()
  })
  remove()
  host.register(fake.adapter)
  gate.resolve(undefined)
  await expect(create).rejects.toMatchObject({ code: 'oa/unknown-result' })
  expect(await send).toMatchObject({ status: 'unknown' })
  expect(store.state.bindings.map(row => row.id)).toEqual([ref.id])
})

it('serializes independent sends per Session through receipt persistence without blocking other Sessions', async () => {
  const first = await chat.create(fake.input, live)
  const other = await chat.create({ ...fake.input, operationId: brandString<OperationId>('two') }, live)
  const gate = Promise.withResolvers<undefined>()
  fake.channel.send.mockImplementationOnce(async (_ref, input, messageId) => {
    await gate.promise
    return { status: 'accepted', operationId: input.operationId, messageId }
  })
  const inFlight = chat.send(first, prompt, live)
  await vi.waitFor(() => { expect(fake.channel.send).toHaveBeenCalledOnce() })
  const duplicate = chat.send(first, prompt, live)
  const next = { ...prompt, operationId: brandString<OperationId>('next') }
  const queued = chat.send(first, next, live)
  const independent = await chat.send(other, prompt, live)
  expect(independent.status).toBe('accepted')
  expect(fake.channel.send).toHaveBeenCalledTimes(2)
  expect(store.state.sends.filter(row => row.id === first.id)).toHaveLength(1)
  gate.resolve(undefined)
  expect(await inFlight).toEqual(await duplicate)
  expect(await queued).toMatchObject({ operationId: next.operationId, status: 'accepted' })
  expect(fake.channel.send).toHaveBeenCalledTimes(3)
})

it.each(['the same', 'a new'])('retries a first-attempt busy after restart with %s operation id', async (kind) => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'busy' })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/busy', details: { retryable: true } })
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  host.register(fake.adapter)
  expect(store.state.sends).toEqual([])
  const input = kind === 'the same' ? prompt : { ...prompt, operationId: brandString<OperationId>('fresh') }
  const receipt = await host.send(ref, input, live)
  expect(receipt.status).toBe('accepted')
  expect(await host.send(ref, input, live)).toEqual(receipt)
  expect(fake.channel.send).toHaveBeenCalledTimes(2)
})

it('releases only the unbound reservation after creation preflight is busy', async () => {
  const kept = await chat.create(fake.input, live)
  const second = { ...fake.input, operationId: brandString<OperationId>('second') }
  fake.adapter.create.mockRejectedValueOnce({ code: 'busy' })
  await expect(chat.create(second, live)).rejects.toMatchObject({ code: 'oa/busy', details: { retryable: true } })
  expect(store.state.creates).toMatchObject([{ proposedId: kept.id }])
  expect(await chat.create(second, live)).not.toEqual(kept)
  expect(fake.adapter.create).toHaveBeenCalledTimes(3)
})

it('withdraws only the busy send and admits its queued successor without losing another Session receipt', async () => {
  const first = await chat.create(fake.input, live)
  const second = await chat.create({ ...fake.input, operationId: brandString<OperationId>('second') }, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  const unknown = await chat.send(first, prompt, live)
  const gate = Promise.withResolvers<never>()
  fake.channel.send.mockReturnValueOnce(gate.promise)
  const refused = expect(chat.send(second, prompt, live)).rejects.toMatchObject({ code: 'oa/busy', details: { retryable: true } })
  await vi.waitFor(() => { expect(fake.channel.send).toHaveBeenCalledTimes(2) })
  const next = { ...prompt, operationId: brandString<OperationId>('next') }
  const queued = chat.send(second, next, live)
  await new Promise(resolve => setImmediate(resolve))
  expect(fake.channel.send).toHaveBeenCalledTimes(2)
  gate.reject({ code: 'busy' })
  await refused
  const accepted = await queued
  expect(accepted).toMatchObject({ status: 'accepted', operationId: next.operationId })
  expect(store.state.sends).toMatchObject([{ id: first.id, ...unknown }, { id: second.id, ...accepted }])
})

it('keeps a creation claimed by the Session feed before a late busy reply', async () => {
  const reply = Promise.withResolvers<never>()
  fake.adapter.create.mockReturnValueOnce(reply.promise)
  const reader = index.follow(query, live)[Symbol.asyncIterator]()
  try {
    await reader.next()
    await index.list(query, live)
    const creating = chat.create(fake.input, live)
    await vi.waitFor(() => { expect(fake.adapter.create).toHaveBeenCalledOnce() })
    const id = fake.adapter.create.mock.calls[0]![0].proposedId
    fake.sessions.push({ kind: 'upsert', entry: fake.session(id) })
    await vi.waitFor(() => { expect(store.state.creates[0]?.phase).toBe('bound') })
    reply.reject({ code: 'busy' })
    expect(await creating).toEqual({ hostId, id })
    expect(store.state.creates).toMatchObject([{ phase: 'bound', proposedId: id }])
    expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
    expect(fake.adapter.create).toHaveBeenCalledOnce()
  } finally { await reader.return?.() }
})

it.each(['busy', 'invalid'])('keeps a user message confirmed before a late %s reply', async (code) => {
  const ref = await chat.create(fake.input, live)
  const gate = Promise.withResolvers<never>()
  fake.channel.send.mockReturnValueOnce(gate.promise)
  const pending = chat.send(ref, prompt, live)
  await vi.waitFor(() => { expect(fake.channel.send).toHaveBeenCalledOnce() })
  const messageId = fake.channel.send.mock.calls[0]![2]
  const cursor = brandString<Cursor>('confirmed')
  const reader = chat.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const update = reader.next()
  fake.conversation.push({ kind: 'upsert', cursor, row: {
    id: brandString<ItemId>('item'), turn: brandString<TurnId>('turn'), order: 1,
    item: { kind: 'update', update: {
      sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: 'sent' },
    } },
  } })
  await update
  gate.reject({ code })
  expect(await pending).toMatchObject({ status: 'accepted', messageId })
  await reader.return?.()
})

it('rejects unowned observations, duplicate claims and identity changes atomically', async () => {
  const { adapter, session, input } = fake
  const ref = await chat.create(input, live)
  const actual = session(ref.id)
  const foreign = provider('foreign').session('other')
  const { claimedId, ...unclaimed } = actual
  const before = readFileSync(path, 'utf8')
  expect(await store.update(state => bind(state, adapter, unclaimed))).toBe(claimedId)
  await store.update((state) => { applyFrame(state, adapter, { kind: 'remove', key: session('missing').native }) })
  for (const entry of [
    foreign, { ...actual, agentId: foreign.agentId }, { ...actual, cwd: '/other' },
    { ...actual, claimedId: brandString<OaSessionId>('new') },
    { ...unclaimed, native: session('new').native },
  ]) await expect(store.update(state => bind(state, adapter, entry))).rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(store.update((state) => { applyFrame(state, adapter, { kind: 'remove', key: foreign.native }) }))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(store.update((state) => { applyFrame(state, adapter, { kind: 'baseline', entries: [actual, actual] }) }))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  expect(readFileSync(path, 'utf8')).toBe(before)
  const observed = session('enumerated')
  await store.update(state => bind(state, adapter, observed))
  await expect(store.update(state => bind(state, adapter, { ...observed, cwd: '/other' })))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  await store.update((state) => { state.bindings = state.bindings.filter(row => row.id === ref.id) })
  const reserved = { input, proposedId: ref.id, resources: carriesNothing }
  await expect(store.update(state => bind(state, adapter, session('new'), reserved)))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(store.update(state => bind(state, adapter, { ...actual, cwd: '/different' }, reserved)))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(store.update((state) => {
    state.creates.length = 0
    bind(state, adapter, actual, reserved)
  })).rejects.toMatchObject({ code: 'oa/storage' })
  await expect(store.update((state) => {
    state.creates[0]!.phase = 'bound'
    bind(state, adapter, session('reassigned'), reserved)
  })).rejects.toMatchObject({ code: 'oa/conflict' })
  expect(readFileSync(path, 'utf8')).toBe(before)
})

it('refuses inconsistent snapshots without replacing the last valid generation', async () => {
  const ref = await chat.create(fake.input, live)
  await chat.send(ref, prompt, live)
  const before = readFileSync(path, 'utf8')
  const [original] = store.state.creates
  for (const patch of [
    { cwd: '/other' }, { agentId: brandString<AgentId>('other') },
    { provider: provider('other').adapter.key }, { instance: brandString<typeof fake.adapter.instance>('other') },
    { proposedId: brandString<OaSessionId>('missing') },
  ]) await expect(store.update((state) => {
    state.creates[0] = { ...original!, ...patch }
  })).rejects.toMatchObject({ code: 'oa/conflict' })
  await expect(store.update((state) => {
    state.creates = []
    state.bindings = []
  })).rejects.toMatchObject({ code: 'oa/conflict' })
  expect(readFileSync(path, 'utf8')).toBe(before)
  await host.close()
  expect(() => store.update(() => undefined)).toThrow('Cannot safely')
  await expect(IndexStore.open(root, brandString<HostId>('other'))).rejects.toMatchObject({ code: 'oa/storage' })
  chmodSync(path, 0o644)
  await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
  chmodSync(join(root, 'oa/contract'), 0o755)
  await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
  expect(readFileSync(path, 'utf8')).toBe(before)
})

it('enforces per-Session capabilities and never treats incoming agent text as a receipt', async () => {
  const ref = await chat.create(fake.input, live)
  await store.update((state) => { state.bindings[0]!.actions = ['follow'] })
  await expect(chat.cancel(ref, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  const messages = chat.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const reading = messages.next()
  fake.conversation.push({ kind: 'upsert', cursor: brandString<Cursor>('head'), row: {
    id: brandString<ItemId>('row'), turn: brandString<TurnId>('turn'), order: 1,
    item: { kind: 'update', update: {
      sessionUpdate: 'agent_message_chunk', messageId: brandString<MessageId>('any'), content: { type: 'text', text: 'hello' },
    } },
  } })
  expect((await reading).value).toMatchObject({ kind: 'upsert' })
  await messages.return?.()
  expect(fake.channel.cancel).not.toHaveBeenCalled()
  expect(store.state.sends).toEqual([])
})

it('retains another provider when replacing a baseline and rejects late Session frames', async () => {
  const local = provider('local')
  const foreign = local.session('local')
  await store.update(state => bind(state, local.adapter, foreign))
  const read = index.follow(query, live)[Symbol.asyncIterator]()
  await read.next()
  await vi.waitFor(() => { expect(fake.sessions.size).toBe(1) })
  const update = read.next()
  fake.sessions.push({ kind: 'upsert', entry: fake.session('visible') })
  await update
  const pending = read.next()
  fake.sessions.push({ kind: 'baseline', entries: [] })
  expect((await pending).value).toMatchObject({ kind: 'remove', key: { id: 'visible' } })
  expect(store.state.bindings.find(row => row.id === foreign.claimedId)?.removed).toBe(false)
  const original = store.update.bind(store)
  const change = vi.spyOn(store, 'update')
  change.mockImplementationOnce((edit) => {
    remove()
    return original(edit)
  })
  const publish = vi.spyOn(Changes.prototype, 'publish')
  fake.sessions.push({ kind: 'upsert', entry: fake.session('stale') })
  await vi.waitFor(() => { expect(change).toHaveBeenCalledOnce() })
  await read.return?.()
  // Only disposal may publish: the Sessions and the extensions. A revoked generation cannot announce readiness after its write.
  expect(publish).toHaveBeenCalledTimes(2)
  publish.mockRestore()
  expect(store.state.bindings.some(row => row.id === 'stale')).toBe(false)
})

it('discards a late catalog frame from a revoked registration', async () => {
  const delayed = Promise.withResolvers<undefined>()
  fake.adapter.catalog.mockImplementationOnce(async function* () {
    await delayed.promise
    yield { kind: 'baseline', entries: [fake.entry] }
  })
  const list = catalog.list(query, live)
  remove()
  delayed.resolve(undefined)
  expect((await list).filter(isConnected)).toEqual([])
})

it.each(['frame', 'failure'])('ignores late conversation %s after cancellation', async (late) => {
  const ref = await chat.create(fake.input, live)
  const delayed = Promise.withResolvers<undefined>()
  fake.channel.follow.mockImplementationOnce(async function* () {
    await delayed.promise
    if (late === 'failure') throw new Error('late')
    yield { kind: 'pending', cursor: brandString<Cursor>('late'), requests: [] }
  })
  const reader = new AbortController()
  const next = chat.follow(ref, undefined, reader.signal)[Symbol.asyncIterator]().next()
  reader.abort()
  delayed.resolve(undefined)
  expect((await next).done).toBe(true)
  expect(fake.channel.cancel).not.toHaveBeenCalled()
})

it('refuses a list and a freeze whose caller is gone', async () => {
  await expect(index.list(query, AbortSignal.abort())).rejects.toMatchObject({ code: 'oa/cancelled' })
  await expect(host.operations.freeze(AbortSignal.abort())).rejects.toMatchObject({ code: 'oa/cancelled' })
})

it('declines a revoked creation at the transaction boundary', async () => {
  const original = store.update.bind(store)
  fake.adapter.create.mockImplementationOnce((request) => {
    vi.spyOn(store, 'update').mockImplementationOnce((edit) => {
      remove()
      return original(edit)
    })
    return Promise.resolve(fake.session(request.proposedId))
  })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  expect(store.state.bindings).toEqual([])
})

it('never invents a receipt or a binding when a reservation is missing', async () => {
  fake.adapter.create.mockImplementationOnce(async () => {
    await store.update((state) => { state.creates = [] })
    throw new Error('lost')
  })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/storage' })
  await host.operations.confirm(brandString<OaSessionId>('missing'), brandString<MessageId>('other'), 'accepted')
  expect(store.state.sends).toEqual([])
  expect(store.state.bindings).toEqual([])
})

it('serves a second list from the shared baseline and blocks new subscriptions after shutdown', async () => {
  const reader = catalog.follow(query, live)[Symbol.asyncIterator]()
  await reader.next()
  await reader.next()
  expect(await listed(query)).toEqual([{ ...fake.entry, label: 'Agent remote', order: 0 }])
  expect(fake.adapter.catalog).toHaveBeenCalledOnce()
  await reader.return?.()
  await host.close()
  await expect(index.list(query, live)).rejects.toMatchObject({ code: 'oa/cancelled' })
  expect(fake.adapter.sessions).not.toHaveBeenCalled()
})

it('refreshes a cached Session on the next list without a persistent reader', async () => {
  const ref = await chat.create(fake.input, live)
  expect(await index.list(query, live)).toMatchObject([{ ref, archived: false }])
  const newer = { ...fake.session(ref.id), archived: true, updatedAt: 12 }
  fake.adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [newer] }))
  expect(await index.list(query, live)).toMatchObject([{ ref, archived: true }])
})

it('discards an index frame that arrives after the final reader leaves', async () => {
  const late = Promise.withResolvers<undefined>()
  const finished = Promise.withResolvers<undefined>()
  fake.adapter.sessions.mockImplementationOnce(async function* () {
    try {
      await late.promise
      yield { kind: 'upsert', entry: fake.session('late') }
    } finally { finished.resolve(undefined) }
  })
  const reader = index.follow(query, live)[Symbol.asyncIterator]()
  await reader.next()
  await reader.return?.()
  late.resolve(undefined)
  await finished.promise
  expect(store.state.bindings).toEqual([])
})

it('a provider whose catalog never answers must not hide another provider', async () => {
  const slow = provider('slow')
  slow.adapter.catalog.mockImplementation(async function* (_query, signal) {
    await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
  })
  host.register(slow.adapter)
  const result = await catalog.list(query, live)
  expect(result.map(row => row.id)).toContain(fake.entry.id)
  expect(result.find(row => row.id === slow.entry.id)?.label).toBe('Agent slow')
  expect(result.find(row => row.id === slow.entry.id)).toMatchObject({ availability: 'loading', capabilities: [] })
})

it('a provider whose Session feed never answers must not hide another provider', async () => {
  const ref = await chat.create(fake.input, live)
  const slow = provider('slow')
  slow.adapter.sessions.mockImplementation(async function* (signal) {
    await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
  })
  host.register(slow.adapter)
  const result = (await index.list(query, live)).map(row => row.ref.id)
  expect(result).toEqual([ref.id])
})

it('ordinary prompt text with surrounding whitespace is accepted', async () => {
  const ref = await chat.create(fake.input, live)
  for (const [index, text] of ['first line\n', '    indented code', 'trailing space '].entries()) {
    const operationId = brandString<OperationId>('ws' + String(index))
    const result = await chat.send(ref, { operationId, prompt: [{ type: 'text', text }] }, live)
    expect(result.status).toBe('accepted')
    expect(fake.channel.send.mock.calls[index]?.[1].prompt[0]).toEqual({ type: 'text', text })
  }
})

it('a definite send failure is the shared result for the same operation', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'login-required' })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/login-required' })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/login-required' })
  expect(fake.channel.send).toHaveBeenCalledOnce()
})

it('a definite create failure is the shared result for the same operation', async () => {
  fake.adapter.create.mockRejectedValueOnce({ code: 'login-required' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/login-required' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/login-required' })
  expect(fake.adapter.create).toHaveBeenCalledOnce()
})

it('a create retry after restart re-queries the provider instead of failing', async () => {
  fake.adapter.create.mockRejectedValueOnce(new Error('lost after commit'))
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  const actual = { ...fake.session('actual'), claimedId: id }
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [actual] }))
  host.register(fake.adapter)
  const result = (await host.create(fake.input, live)).id
  const listed = await host.listSessions(query, live)
  const afterList = (await host.create(fake.input, live)).id
  expect({ result, listed: listed.map(row => row.ref.id), afterList, calls: fake.adapter.create.mock.calls.length })
    .toEqual({ result: id, listed: [id], afterList: id, calls: 1 })
})

it('an unclaimed foreign Session in a baseline does not take the provider offline', async () => {
  const ref = await chat.create(fake.input, live)
  const own = fake.session(ref.id)
  const { claimedId: _ignored, ...stray } = fake.session('created-elsewhere')
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [own, stray] }))
  const rows = await index.list(query, live)
  expect(rows.map(row => [row.ref.id, row.reachable])).toEqual([[ref.id, true]])
  expect(report).not.toHaveBeenCalled()
})

it('an unrecognized provider exception is reported on the Host', async () => {
  const ref = await chat.create(fake.input, live)
  fake.adapter.mutate.mockRejectedValueOnce(new TypeError('provider bug'))
  await expect(index.archive(ref, live)).rejects.toMatchObject({ code: 'oa/offline' })
  expect(report).toHaveBeenCalledOnce()
})

it('create waits for a settled entry instead of failing on the first loading frame', async () => {
  fake.adapter.catalog.mockImplementation(async function* (_query, signal) {
    yield { kind: 'baseline', entries: [{ ...fake.entry, availability: 'loading', capabilities: [] }] }
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    yield* fake.catalog.read(signal, { kind: 'upsert', entry: fake.entry })
  })
  expect(typeof (await chat.create(fake.input, live)).id).toBe('string')
})

it('retains the safe diagnostic and original cause on the Host only', async () => {
  const ref = await chat.create(fake.input, live)
  const cause = new TypeError('private token')
  fake.adapter.mutate.mockRejectedValueOnce(cause)
  await expect(index.rename(ref, '  Name  ', live)).rejects.toMatchObject({ code: 'oa/offline', cause })
  expect(fake.adapter.mutate.mock.calls[0]?.[1]).toEqual({ kind: 'rename', title: '  Name  ' })
  expect(report.mock.calls).toEqual([[{ provider: fake.adapter.key, category: 'TypeError', operation: 'rename' }]])
  fake.channel.cancel.mockRejectedValueOnce({ code: 'stale', message: 'token' })
  await expect(chat.cancel(ref, live)).rejects.toMatchObject({ code: 'oa/stale' })
  expect(report).toHaveBeenCalledOnce()
  fake.adapter.refresh.mockRejectedValueOnce('private')
  await expect(catalog.refresh(query, live)).rejects.toMatchObject({ code: 'oa/offline' })
  expect(report).toHaveBeenLastCalledWith({ provider: fake.adapter.key, category: 'string', operation: 'refresh' })
})

it('skips an unclaimed upsert and accepts a late matching claim', async () => {
  const { claimedId: _ignored, ...unknown } = fake.session('unknown')
  await store.update((state) => { applyFrame(state, fake.adapter, { kind: 'upsert', entry: unknown }) })
  expect(store.state.bindings).toEqual([])
  fake.adapter.create.mockRejectedValueOnce({ code: 'invalid' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  const proposed = fake.adapter.create.mock.calls[0]![0].proposedId
  await store.update(state => bind(state, fake.adapter, fake.session(proposed)))
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id: proposed })
})

it('retains definite errors across restart and requires a new operation for another attempt', async () => {
  const ref = await chat.create(fake.input, live)
  const failed = { ...fake.input, operationId: brandString<OperationId>('reject') }
  fake.adapter.create.mockRejectedValueOnce({ code: 'login-required' })
  fake.channel.send.mockRejectedValueOnce({ code: 'login-required' })
  const denied = { code: 'oa/login-required', details: { code: 'login-required', retryable: false } }
  await expect(host.create(failed, live)).rejects.toMatchObject(denied)
  await expect(host.send(ref, prompt, live)).rejects.toMatchObject(denied)
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  host.register(fake.adapter)
  await expect(host.create(failed, live)).rejects.toMatchObject(denied)
  await expect(host.send(ref, prompt, live)).rejects.toMatchObject(denied)
  expect(fake.adapter.create).toHaveBeenCalledTimes(2)
  expect(fake.channel.send).toHaveBeenCalledOnce()
  const operationId = brandString<OperationId>('after-login')
  expect(await host.send(ref, { ...prompt, operationId }, live)).toMatchObject({ status: 'accepted' })
  expect(await host.create({ ...fake.input, operationId }, live)).not.toEqual(ref)
})

it('does not infer a binding after its provider has been removed', async () => {
  fake.adapter.create.mockRejectedValueOnce({ code: 'unknown-result' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  remove()
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  expect(fake.adapter.create).toHaveBeenCalledOnce()
})

it('rechecks lost creation on an already active provider and shares its new stream', async () => {
  const feed = index.follow(query, live)[Symbol.asyncIterator]()
  await feed.next()
  await index.list(query, live)
  fake.adapter.create.mockRejectedValueOnce({ code: 'timeout' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  fake.adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal, {
    kind: 'baseline', entries: [{ ...fake.session('native'), claimedId: id }],
  }))
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
  expect((await feed.next()).value).toMatchObject({ kind: 'upsert', entry: { ref: { id } } })
  expect(fake.sessions.size).toBe(1)
  await feed.return?.()
})

it('rejects a definite send error if the operation record disappeared', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockImplementationOnce(async () => {
    await store.update((state) => { state.sends = [] })
    throw Object.assign(new Error(), { code: 'invalid' })
  })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/storage' })
})

it('promotes a failed receipt when the timeline proves delivery', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'invalid' })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  const messageId = fake.channel.send.mock.calls[0]![2]
  const stream = chat.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const update = stream.next()
  fake.conversation.push({ kind: 'upsert', cursor: brandString<Cursor>('late'), row: {
    id: brandString<ItemId>('item'), turn: brandString<TurnId>('turn'), order: 1,
    item: { kind: 'update', update: {
      sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: 'sent' },
    } },
  } })
  await update
  expect(await chat.send(ref, prompt, live)).toMatchObject({ status: 'accepted', messageId })
  expect(fake.channel.send).toHaveBeenCalledOnce()
  expect(store.state.sends[0]).not.toHaveProperty('failure')
  await stream.return?.()
})

it('lets a slow Session source recover while another source stays visible', async () => {
  const ref = await chat.create(fake.input, live)
  fake.adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal))
  const reader = index.follow(query, live)[Symbol.asyncIterator]()
  await reader.next()
  expect(await index.list(query, live)).toMatchObject([{ ref, reachable: false }])
  expect((await reader.next()).value).toMatchObject({ entry: { ref, reachable: false } })
  fake.sessions.push({ kind: 'baseline', entries: [fake.session(ref.id)] })
  expect((await reader.next()).value).toMatchObject({ entry: { ref, reachable: true } })
  await reader.return?.()
})

it('limits waiting for the selected agent while it is still being looked for', async () => {
  fake.adapter.catalog.mockImplementationOnce((_query, signal) =>
    fake.catalog.read(signal, { kind: 'baseline', entries: [{ ...fake.entry, availability: 'loading' }] }))
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/timeout' })
  expect(fake.adapter.create).not.toHaveBeenCalled()
})

it('opens after a crash although another process has the PID now, and never while that Host still runs', async () => {
  const ref = await chat.create(fake.input, live)
  await host.close()
  const lock = join(root, 'oa/contract/index.json.lock')
  const other = spawn('/bin/sleep', ['60'])
  try {
    const { pid } = other
    writeFileSync(lock, `${String(pid)}\nThu Jan  1 00:00:00 1970\n`, { mode: 0o600 })
    const taken = await IndexStore.open(root, hostId, 1_000)
    expect(taken.state.bindings[0]?.id).toEqual(ref.id)
    await taken.close()
    const started = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { LC_ALL: 'C', TZ: 'UTC' } }).trim()
    writeFileSync(lock, `${String(pid)}\n${started}\n`, { mode: 0o600 })
    await expect(IndexStore.open(root, hostId, 200)).rejects.toMatchObject({ code: 'FILE_LOCK_TIMEOUT' })
  } finally {
    other.kill()
    rmSync(lock, { force: true })
  }
})

it('waits for the previous Host to release its exclusive writer lock', async () => {
  const ref = await chat.create(fake.input, live)
  const next = IndexStore.open(root, hostId)
  await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
  await host.close()
  const acquired = await next
  try {
    expect(acquired.state.bindings[0]?.id).toEqual(ref.id)
  } finally { await acquired.close() }
})

it('a late claim for a rejected reservation does not take the provider offline', async () => {
  const kept = await chat.create(fake.input, live)
  fake.adapter.create.mockRejectedValueOnce({ code: 'invalid' })
  const failed = { ...fake.input, operationId: brandString<OperationId>('rejected') }
  await expect(chat.create(failed, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  const proposed = fake.adapter.create.mock.calls[1]![0].proposedId
  report.mockClear()
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, {
    kind: 'baseline', entries: [fake.session(kept.id), { ...fake.session('late-native'), claimedId: proposed }],
  }))
  const rows = await index.list(query, live)
  expect(rows.map(row => [row.ref.id, row.reachable])).toContainEqual([kept.id, true])
  expect(await chat.create(failed, live)).toEqual({ hostId, id: proposed })
  expect(fake.adapter.create).toHaveBeenCalledTimes(2)
  expect(report).not.toHaveBeenCalled()
})

it('a provider cancellation is not replayed forever as a retryable failure', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'cancelled' })
  const first = await chat.send(ref, prompt, live)
  expect(first.status).toBe('unknown')
  expect(await chat.send(ref, prompt, live)).toEqual({ ...first, status: 'accepted' })
  expect(fake.channel.send.mock.calls.map(call => call[2])).toEqual([first.messageId, first.messageId])
})

it('a storage failure while applying Session frames is reported on the Host', async () => {
  await chat.create(fake.input, live)
  report.mockClear()
  vi.spyOn(store, 'update').mockRejectedValueOnce(failure('storage', new Error('ENOSPC')))
  const rows = await index.list(query, live)
  expect(rows.every(row => !row.reachable)).toBe(true)
  expect(report.mock.calls).toEqual([[{ provider: fake.adapter.key, operation: 'sessions', category: 'storage' }]])
})

it('keeps the unresolved send exclusive across re-registration until its own retry succeeds', async () => {
  const ref = await chat.create(fake.input, live)
  const next = { ...prompt, operationId: brandString<OperationId>('next') }
  fake.channel.send.mockRejectedValueOnce({ code: 'cancelled' })
  const original = await chat.send(ref, prompt, live)
  remove()
  const replacement = provider()
  host.register(replacement.adapter)
  replacement.channel.send.mockRejectedValueOnce({ code: 'cancelled' })
  await expect(chat.send(ref, next, live)).rejects.toMatchObject({ code: 'oa/busy' })
  await expect(chat.send(ref, { ...prompt, prompt: [{ type: 'text', text: 'other' }] }, live))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  expect(replacement.channel.send).not.toHaveBeenCalled()
  expect(await chat.send(ref, prompt, live)).toEqual(original)
  expect(store.state.sends[0]?.status).toBe('unknown')
  expect(await chat.send(ref, prompt, live)).toEqual({ ...original, status: 'accepted' })
  expect(replacement.channel.send.mock.calls.map(call => call[2])).toEqual([original.messageId, original.messageId])
  expect((await chat.send(ref, next, live)).messageId).not.toEqual(original.messageId)
})

it('reconciles provider cancellation of creation without caching a rejection', async () => {
  fake.adapter.create.mockRejectedValueOnce({ code: 'cancelled' })
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  expect(store.state.creates[0]?.phase).toBe('unknown')
  fake.adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal, {
    kind: 'baseline', entries: [fake.session(id)],
  }))
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
  expect(fake.adapter.create).toHaveBeenCalledOnce()
})

it('preserves an existing binding when a baseline omits the claimed id', async () => {
  const ref = await chat.create(fake.input, live)
  const { claimedId: _ignored, ...observed } = fake.session(ref.id)
  fake.adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [observed] }))
  expect(await index.list(query, live)).toMatchObject([{ ref, reachable: true }])
})

it('rejects a damaged failure record and a missing receipt at commit time', async () => {
  const ref = await chat.create(fake.input, live)
  await expect(store.update((state) => { state.creates[0]!.failure = 'invalid' })).rejects.toMatchObject({ code: 'oa/conflict' })
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  const { messageId } = await chat.send(ref, prompt, live)
  const loss = store.update((state) => { state.sends = [] })
  const confirmation = host.operations.confirm(ref.id, messageId, 'accepted')
  await loss
  await expect(confirmation).rejects.toMatchObject({ code: 'oa/storage' })
})

it('keeps an aborted registration out of diagnostic logs', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockImplementationOnce(async () => {
    remove()
    throw new DOMException('revoked', 'AbortError')
  })
  expect(await chat.send(ref, prompt, live)).toMatchObject({ status: 'unknown' })
  expect(report).not.toHaveBeenCalled()
})

it.each(['invalid', 'login-required', 'busy'])('retains an unknown send after %s preflight in a new generation', async (code) => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  const original = await chat.send(ref, prompt, live)
  remove()
  const replacement = provider()
  host.register(replacement.adapter)
  replacement.channel.send.mockRejectedValueOnce({ code })
  if (code === 'busy') expect(await chat.send(ref, prompt, live)).toEqual(original)
  else await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/' + code })
  expect(store.state.sends).toMatchObject([original])
  const next = { ...prompt, operationId: brandString<OperationId>('fresh') }
  await expect(chat.send(ref, next, live)).rejects.toMatchObject({ code: 'oa/busy' })
  expect(replacement.channel.send.mock.calls.map(call => call[2])).toEqual([original.messageId])
  expect(await chat.send(ref, prompt, live)).toEqual({ ...original, status: 'accepted' })
  expect(await chat.send(ref, next, live)).toMatchObject({ status: 'accepted' })
})

it('reports a provider AbortError without an aborted owner or caller', async () => {
  const ref = await chat.create(fake.input, live)
  const cause = new DOMException('private', 'AbortError')
  fake.adapter.mutate.mockRejectedValueOnce(cause)
  await expect(index.archive(ref, live)).rejects.toMatchObject({ code: 'oa/offline', cause })
  expect(report.mock.calls).toEqual([[{ provider: fake.adapter.key, operation: 'archive', category: 'DOMException' }]])
})

it('reports a write failure before dispatch with its cause only on the Host', async () => {
  const cause = new Error('ENOSPC private content')
  vi.spyOn(store, 'update').mockRejectedValueOnce(failure('storage', cause))
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/storage', cause })
  expect(report.mock.calls).toEqual([[{ provider: fake.adapter.key, operation: 'create', category: 'storage' }]])
  expect(fake.adapter.create).not.toHaveBeenCalled()
})

it('prioritizes timeline proof over a rejected retry still in flight', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  const first = await chat.send(ref, prompt, live)
  fake.channel.send.mockImplementationOnce(async () => {
    await host.operations.confirm(ref.id, first.messageId, 'accepted')
    throw Object.assign(new Error('refused'), { code: 'login-required' })
  })
  expect(await chat.send(ref, prompt, live)).toEqual({ ...first, status: 'accepted' })
})

it('reports failed receipt persistence once with the original Host cause', async () => {
  const ref = await chat.create(fake.input, live)
  const cause = new Error('disk unavailable')
  fake.channel.send.mockImplementationOnce(async (_native, { operationId }, messageId) => {
    vi.spyOn(store, 'update').mockRejectedValueOnce(failure('storage', cause))
    return { operationId, messageId, status: 'accepted' }
  })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/storage', cause: { cause } })
  expect(report.mock.calls).toEqual([[{ provider: fake.adapter.key, operation: 'send', category: 'storage' }]])
  expect(store.state.sends[0]?.status).toBe('unknown')
})

it.each(['receipt-first', 'baseline-first', 'lost-receipt'])('keeps a %s binding private until configuration succeeds', async (order) => {
  remove()
  const { adapter, input, configure } = fake
  host.register({ ...adapter, configure })
  const options = { ...input, modelId: 'selected', modeId: 'selected' }
  const response = Promise.withResolvers<NativeSession>()
  adapter.create.mockReturnValueOnce(response.promise)
  const stream = index.follow(query, live)[Symbol.asyncIterator]()
  await stream.next()
  await index.list(query, live)
  configure.mockRejectedValueOnce({ code: 'invalid' })
  const created = chat.create(options, live)
  await vi.waitFor(() => { expect(adapter.create).toHaveBeenCalledOnce() })
  const id = adapter.create.mock.calls[0]![0].proposedId
  const session = fake.session(id)
  if (order !== 'receipt-first') {
    fake.sessions.push({ kind: 'baseline', entries: [session] })
    await vi.waitFor(() => { expect(store.state.creates[0]?.phase).toBe('bound') })
    expect(await index.list(query, live)).toEqual([])
  }
  if (order === 'lost-receipt') response.reject(new Error('lost'))
  else response.resolve(session)
  await expect(created).rejects.toMatchObject({ code: 'oa/invalid', details: { stage: 'configure', retryable: true } })
  expect(store.state.creates[0]).toMatchObject({ phase: 'bound', proposedId: id })
  expect(store.state.creates[0]).not.toHaveProperty('failure')
  await expect(chat.send({ hostId, id }, prompt, live)).rejects.toMatchObject({ code: 'oa/busy' })
  const ref = await chat.create(options, live)
  expect(ref.id).toBe(id)
  expect((await stream.next()).value).toMatchObject({ entry: { ref, modelId: 'selected', modeId: 'selected' } })
  expect(await chat.create(options, live)).toEqual(ref)
  expect(adapter.create).toHaveBeenCalledOnce()
  expect(configure).toHaveBeenCalledTimes(2)
  expect(store.state.creates[0]?.phase).toBe('ready')
  await stream.return?.()
})

it('configures a binding recovered after restart and reuses its native identity', async () => {
  remove()
  const { adapter, configure, input } = fake
  host.register({ ...adapter, configure })
  adapter.create.mockRejectedValueOnce({ code: 'timeout' })
  const options = { ...input, modeId: 'selected' }
  await expect(host.create(options, live)).rejects.toMatchObject({ code: 'oa/unknown-result' })
  const proposed = adapter.create.mock.calls[0]![0].proposedId
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  const actual = { ...fake.session('actual'), claimedId: proposed }
  adapter.sessions.mockImplementationOnce(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [actual] }))
  configure.mockResolvedValueOnce({ ...actual, modeId: 'selected' })
  host.register({ ...adapter, configure })
  expect(await host.create(options, live)).toEqual({ hostId, id: proposed })
  expect(configure.mock.calls[0]?.[0]).toEqual(actual.native)
  expect(adapter.create).toHaveBeenCalledOnce()
  expect(store.state.creates[0]?.phase).toBe('ready')
})

it.each(['mode', 'model', 'native', 'late', 'outdated'])('rejects an incorrect %s readback and leaves bound retryable', async (bad) => {
  remove()
  const { adapter, configure, input } = fake
  const dispose = host.register({ ...adapter, configure })
  const options = { ...input, modelId: 'selected', modeId: 'selected' }
  configure.mockImplementationOnce(async (native) => {
    expect(store.state.creates[0]?.phase).toBe('bound')
    if (bad === 'late') dispose()
    const session = fake.session(native.id)
    if (bad === 'outdated') await store.update(state => bind(state, adapter, { ...session, updatedAt: session.updatedAt + 1 }))
    return {
      ...session, native: bad === 'native' ? fake.session('wrong').native : native,
      modelId: bad === 'model' ? 'wrong' : 'selected', modeId: bad === 'mode' ? 'wrong' : 'selected',
    }
  })
  await expect(host.create(options, live)).rejects.toMatchObject({ details: { stage: 'configure', retryable: true } })
  expect(store.state.creates[0]?.phase).toBe('bound')
  if (bad === 'late') {
    await expect(host.create(options, live)).rejects.toMatchObject({ code: 'oa/offline', details: { stage: 'configure' } })
  }
})

it('waits for the last admitted write before the owner confirms release', async () => {
  const pending = Promise.withResolvers<undefined>()
  const write = host.operations.admit(live, () => pending.promise)
  const confirm = vi.fn()
  await host.close()
  host.operations.whenDrained(confirm)
  await new Promise(resolve => setImmediate(resolve))
  expect(confirm).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await write
  await vi.waitFor(() => { expect(confirm).toHaveBeenCalledOnce() })
})

/** Tells the directory how the daemon has a Session now. */
function told(id: string, fields: Partial<NativeSession>): void {
  const entry = { ...fake.session(id), ...fields }
  const at = fake.created.findIndex(row => row.claimedId === id)
  if (at < 0) fake.created.push(entry)
  else fake.created.splice(at, 1, entry)
  fake.sessions.push({ kind: 'upsert', entry })
}

const parentOf = async (id: string) => (await index.list(query, live)).find(row => row.ref.id === id)?.parent?.id
const natively = (id: string) => ({ nativeParent: brandString<NativeId>(id) })

it('has a Session under the one whose agent opened it as the daemon says, in whatever order it is told, also after a restart', async () => {
  await index.list(query, live)
  told('leaf', natively('child'))
  told('child', natively('root'))
  await vi.waitFor(async () => { expect(await parentOf('leaf')).toBe('child') })
  expect(await parentOf('child')).toBeUndefined()
  told('root', {})
  await vi.waitFor(async () => { expect(await parentOf('child')).toBe('root') })
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 500, report, memoryExtensions().extensions)
  host.register(fake.adapter)
  expect(new Map((await host.listSessions(query, live)).map(row => [row.ref.id, row.parent?.id]))).toEqual(
    new Map([['leaf', 'child'], ['child', 'root'], ['root', undefined]]),
  )
})

it('takes no agent for its own ancestor, whatever its labels say', async () => {
  await index.list(query, live)
  told('one', natively('two'))
  told('two', natively('one'))
  told('own', natively('own'))
  await vi.waitFor(async () => { expect(await index.list(query, live)).toHaveLength(3) })
  expect(await Promise.all(['one', 'two', 'own'].map(parentOf))).toEqual([undefined, undefined, undefined])
})

it('detaches a Session that is at work without stopping it, once the daemon says so', async () => {
  await index.list(query, live)
  told('root', {})
  told('child', { ...natively('root'), status: 'running' })
  told('leaf', natively('child'))
  await vi.waitFor(async () => { expect(await parentOf('leaf')).toBe('child') })
  const child = { hostId, id: brandString<OaSessionId>('child') }
  fake.adapter.mutate.mockRejectedValueOnce({ code: 'offline' })
  await expect(index.detach(child, live)).rejects.toMatchObject({ code: 'oa/offline' })
  expect(await parentOf('child')).toBe('root')
  fake.adapter.mutate.mockImplementationOnce(async () => { told('child', { status: 'running' }) })
  await index.detach(child, live)
  expect([await parentOf('child'), await parentOf('leaf')]).toEqual([undefined, 'child'])
  expect(fake.adapter.mutate.mock.lastCall?.slice(0, 2)).toEqual([fake.session('child').native, { kind: 'detach' }])
  expect(fake.channel.cancel).not.toHaveBeenCalled()
})

it('brings back with a Session those that were put away along with it, and no other', async () => {
  await index.list(query, live)
  const away = (archivedAt: number) => ({ archived: true, archivedAt })
  told('root', away(5))
  told('child', { ...natively('root'), ...away(5) })
  told('leaf', { ...natively('child'), ...away(5) })
  told('before', { ...natively('root'), ...away(4) })
  await vi.waitFor(async () => { expect(await parentOf('leaf')).toBe('child') })
  await index.unarchive({ hostId, id: brandString<OaSessionId>('root') }, live)
  expect(fake.adapter.mutate.mock.calls.map(([native, { kind }]) => [native.id, kind])).toEqual([
    ['root', 'unarchive'], ['child', 'unarchive'], ['leaf', 'unarchive'],
  ])
})

it('tells which Sessions were put away along with the one above, and brings such a one back when it is detached', async () => {
  await index.list(query, live)
  const away = (archivedAt: number) => ({ archived: true, archivedAt })
  told('root', away(5))
  told('child', { ...natively('root'), ...away(5) })
  told('leaf', { ...natively('child'), ...away(5) })
  told('before', { ...natively('root'), ...away(4) })
  await vi.waitFor(async () => { expect(await parentOf('leaf')).toBe('child') })
  const entries = await index.list(query, live)
  expect(entries.find(({ ref }) => ref.id === 'before')?.archivedAt).toBe(4)
  const along = entries.filter(entry => entry.isArchivedAlong).map(({ ref }) => ref.id)
  expect(along.toSorted()).toEqual(['child', 'leaf'])
  fake.adapter.mutate.mockImplementationOnce(async () => { told('child', away(5)) })
  await index.detach({ hostId, id: brandString<OaSessionId>('child') }, live)
  expect(fake.adapter.mutate.mock.calls.map(([native, { kind }]) => [native.id, kind])).toEqual([
    ['child', 'detach'], ['child', 'unarchive'], ['leaf', 'unarchive'],
  ])
})

it('names the Sessions of agents a conversation tells of, one opened just now as well', async () => {
  await index.list(query, live)
  const ref = await chat.create(fake.input, live)
  const cursor = brandString<Cursor>('c')
  const upsert = (id: string, update: PublicUpdate): ConversationFrame => {
    const row: Row = { id: brandString<ItemId>(id), turn: brandString<TurnId>('t'), order: 1, item: { kind: 'update', update } }
    return { cursor, kind: 'upsert', row }
  }
  const notice = (sender: string) => upsert(`of-${sender}`, {
    sessionUpdate: 'agent_notice', event: 'finished', sender, title: 'Child', text: '', messageId: brandString<MessageId>(sender),
  })
  const follow = chat.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const next = follow.next()
  await vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
  fake.conversation.push(upsert('call', {
    sessionUpdate: 'tool_call', toolCallId: 'call', name: 'create_agent', kind: 'other', status: 'completed',
    detail: { kind: 'call', tool: 'create_agent', input: '{}' }, openedAgent: 'child',
  }))
  told('child', {})
  const shown = async (frame: Promise<IteratorResult<ConversationFrame, unknown>>) => {
    const { done, value } = await frame
    return !done && value.kind === 'upsert' && value.row.item.kind === 'update' ? value.row.item.update : undefined
  }
  const opened = await shown(next)
  expect(opened).toMatchObject({ opened: { hostId, id: 'child' } })
  expect(opened).not.toHaveProperty('openedAgent')
  fake.conversation.push(notice('child'))
  expect(await shown(follow.next())).toMatchObject({ from: { hostId, id: 'child' } })
  fake.conversation.push(notice('of-another-daemon'))
  const unknown = await shown(follow.next())
  expect(unknown).not.toHaveProperty('from')
  expect(unknown).not.toHaveProperty('sender')
  await follow.return?.(undefined)
})

it('lists profiles immediately and checks only the selected agent when another never responds', async () => {
  const slow = provider('slow')
  slow.adapter.catalog.mockImplementation((_query, signal) => slow.catalog.read(signal))
  host.register(slow.adapter)
  remove()
  host.register({ ...fake.adapter, profiles: {
    async access(request, directory) {
      if (request.kind === 'check') expect(await directory.resolve('account')).toMatchObject({ availability: 'ready' })
      return []
    },
  }, profileAccounts: () => [{ provider: 'account', agentId: fake.entry.id }] })
  const book = await catalog.profiles(query, { kind: 'list' }, live)
  expect(book.accounts).toEqual([{ provider: 'account', agentId: fake.entry.id }])
  expect(fake.adapter.catalog).not.toHaveBeenCalled()
  expect(slow.adapter.catalog).not.toHaveBeenCalled()
  await catalog.profiles(query, { kind: 'check', ref: { id: 'one', revision: 'first' } }, live)
  expect(fake.adapter.catalog).toHaveBeenCalledOnce()
})
