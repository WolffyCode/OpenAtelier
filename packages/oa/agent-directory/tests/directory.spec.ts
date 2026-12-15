import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ItemId, TurnId, AgentId, Cursor, HostId, MessageId, OperationId, RequestId } from '@openatelier/agent-contracts/public'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { NativeSession } from '@openatelier/agent-contracts/host'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { applyFrame, bind } from '../src/bindings.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { Catalog, Index, Conversations } from '../src/remote.ts'
import { hostId, provider, query, prompt } from './provider.ts'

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

beforeEach(async (context) => {
  root = isolation(context).env.OA_DATA_ROOT
  path = join(root, 'oa/contract/index.json')
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, 500, report)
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
  expect(await host.resolve(first, live)).toBe('not-mine')
  await expect(chat.create({ ...input, cwd: '/other' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  const second = await chat.create({ ...input, operationId: brandString<OperationId>('other') }, live)
  expect(first.id).not.toEqual(second.id)
  expect(await index.list(query, live)).toHaveLength(2)
  expect(await index.list({ ...query, query: 'PROJECT' }, live)).toHaveLength(2)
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
  expect(fake.adapter.catalog).toHaveBeenCalledOnce()
  first.abort()
  expect((await a.next()).done).toBe(true)
  expect(fake.catalog.size).toBe(1)
  fake.catalog.push({ kind: 'upsert', entry: { ...fake.entry, label: 'Changed' } })
  expect((await b.next()).value).toMatchObject({ kind: 'upsert', entry: { label: 'Changed' } })
  fake.catalog.push({ kind: 'remove', key: fake.entry.id })
  expect((await b.next()).value).toEqual({ kind: 'remove', key: fake.entry.id })
  second.abort()
  expect((await b.next()).done).toBe(true)
  await vi.waitFor(() => { expect(fake.catalog.size).toBe(0) })
})

it('rejects duplicate registrations and keeps delayed disposal from removing the next generation', async () => {
  const other = provider('local', 'embedded')
  expect(() => host.register(fake.adapter)).toThrow('Conflicting')
  expect(() => host.register({ ...other.adapter, agentIds: fake.adapter.agentIds })).toThrow('Conflicting')
  expect(() => host.register({ ...other.adapter, agentIds: [other.entry.id, other.entry.id] })).toThrow('Conflicting')
  const extra = brandString<AgentId>('extra')
  host.register({ ...other.adapter, agentIds: [other.entry.id, extra],
    catalog: (_query, signal) => other.catalog.read(signal, { kind: 'baseline', entries: [other.entry, { ...other.entry, id: extra }] }),
  })
  expect(await catalog.list(query, live)).toHaveLength(3)
  const ref = await chat.create(fake.input, live)
  remove()
  await expect(host.resolve(ref, live)).rejects.toMatchObject({ code: 'oa/offline' })
  expect(await index.list(query, live)).toMatchObject([{ reachable: false, archived: false }])
  host.register(fake.adapter)
  remove()
  expect(await host.resolve(ref, live)).toBe('not-mine')
  await catalog.refresh(query, live)
  expect(fake.adapter.refresh).toHaveBeenCalledOnce()
  expect(other.adapter.refresh).toHaveBeenCalledOnce()
})

it('routes metadata to the actual built-in id and refuses public conversation calls', async () => {
  const builtin = provider('builtin', 'embedded')
  host.register(builtin.adapter)
  const actual = builtin.session('actual')
  builtin.adapter.create.mockResolvedValue(actual)
  const ref = await chat.create({ ...builtin.input, modeId: 'selected', modelId: 'selected' }, live)
  expect(ref.id).toBe(actual.claimedId)
  expect(await host.resolve(ref, live)).toBe('mine')
  await index.rename(ref, 'renamed', live)
  await index.archive(ref, live)
  await index.unarchive(ref, live)
  await index.markRead(ref, live)
  expect(builtin.adapter.mutate.mock.calls.map(call => call[1].kind)).toEqual(['rename', 'archive', 'unarchive', 'mark-read'])
  await expect(index.rename(ref, ' ', live)).rejects.toMatchObject({ code: 'oa/invalid' })
  for (const operation of [
    () => chat.send(ref, prompt, live),
    () => chat.respond(ref, requestId, answer, live),
    () => chat.cancel(ref, live),
    () => chat.follow(ref, undefined, live)[Symbol.asyncIterator]().next(),
  ]) await expect(operation()).rejects.toMatchObject({ code: 'oa/unsupported' })
  expect(fake.channel.send).not.toHaveBeenCalled()
  await expect(chat.create({ ...builtin.input, operationId: brandString<OperationId>('collision') }, live))
    .rejects.toMatchObject({ code: 'oa/conflict' })
})

it('keeps accepted writes after caller cancellation, freezes admission and drains once', async () => {
  const controller = new AbortController()
  const created = Promise.withResolvers<NativeSession>()
  fake.adapter.create.mockReturnValue(created.promise)
  const opening = chat.create(fake.input, controller.signal)
  await vi.waitFor(() => { expect(fake.adapter.create).toHaveBeenCalledOnce() })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  const claim = host.resolve({ hostId, id }, live)
  await expect(chat.create({ ...fake.input, cwd: '/different' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  controller.abort()
  await expect(opening).rejects.toMatchObject({ code: 'oa/cancelled' })
  expect(await host.operations.inspect()).toBe('active')
  const drain = host.operations.freeze(live)
  await expect(chat.create(fake.input, live)).rejects.toMatchObject({ code: 'oa/busy' })
  expect(await host.operations.stop()).toMatchObject({ kind: 'pending' })
  created.resolve(fake.session(id))
  await drain
  expect(await claim).toBe('not-mine')
  expect(await host.operations.inspect()).toBe('idle')
  host.operations.thaw()
  expect(await chat.create(fake.input, live)).toEqual({ hostId, id })
  expect(await host.operations.stop()).toEqual({ kind: 'stopped' })
})

it('retains an unconfirmed delivery across restart without storing text or repeating a send', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce(new Error('connection lost'))
  const receipt = await chat.send(ref, prompt, live)
  expect(receipt.status).toBe('unknown')
  expect(readFileSync(path, 'utf8')).not.toContain('secret-prompt')
  expect(readFileSync(path + '.previous', 'utf8')).not.toContain('secret-prompt')
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, 500, report)
  host.register(fake.adapter)
  expect(await host.send(ref, prompt, live)).toEqual(receipt)
  await expect(host.send(ref, { ...prompt, prompt: [{ type: 'text', text: 'changed' }] }, live))
    .rejects.toMatchObject({ code: 'oa/conflict' })
  expect(fake.channel.send).toHaveBeenCalledOnce()
})

it('stops before dispatch on invalid paths, unavailable choices, bad targets and wrong Host', async () => {
  for (const input of [
    { ...fake.input, cwd: 'relative' }, { ...fake.input, cwd: '/a/../b' },
    { ...fake.input, modeId: 'plan' }, { ...fake.input, modelId: 'missing' },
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
  expect((await reading.next()).done).toBe(true)
})

it('rejects concurrent writers and preserves corrupted snapshots', async () => {
  await expect(IndexStore.open(root, hostId)).rejects.toThrow('writer lock')
  await host.close()
  for (const content of ['{', '{"formatVersion":2}']) {
    writeFileSync(path, content, { mode: 0o600 })
    await expect(IndexStore.open(root, hostId)).rejects.toMatchObject({ code: 'oa/storage' })
    expect(readFileSync(path, 'utf8')).toBe(content)
    expect(existsSync(path + '.lock')).toBe(false)
  }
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
  fake.sessions.push({ kind: 'upsert', entry: { ...session, updatedAt: 15, title: 'New' } })
  expect((await first.next()).value).toMatchObject({ entry: { title: 'New' } })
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
    id: brandString<ItemId>('item'), turn: brandString<TurnId>('turn'),
    item: { kind: 'update', update: {
      sessionUpdate: 'user_message_chunk', messageId: receipt.messageId, content: { type: 'text', text: 'hello' },
    } },
  } as const
  const cursor = brandString<Cursor>('cursor')
  const reading = chat.follow(ref, cursor, live)[Symbol.asyncIterator]()
  const baseline = reading.next()
  fake.conversation.push({ kind: 'baseline', cursor, page: { rows: [row], pending: [], hasEarlier: false } })
  expect((await baseline).value).toMatchObject({ kind: 'baseline' })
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

it('waits for each catalog baseline but isolates a failed source and its stale disposer', async () => {
  const local = provider('local', 'embedded')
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
  expect((await listing).map(row => row.id)).toEqual([local.entry.id, fake.entry.id])
  fake.adapter.catalog.mockImplementationOnce(() => { throw new Error('offline') })
  expect(await catalog.list(query, live)).toEqual([local.entry])
  expect(report).toHaveBeenCalledOnce()
  expect(await chat.create(local.input, live)).toMatchObject({ hostId })
})

it('signals removal and reactivation on an existing subscription', async () => {
  const reader = catalog.follow(query, live)[Symbol.asyncIterator]()
  await reader.next()
  remove()
  expect((await reader.next()).value).toMatchObject({ entry: { availability: 'unreachable', capabilities: [] } })
  host.register(fake.adapter)
  expect((await reader.next()).value).toMatchObject({ entry: { availability: 'ready' } })
  await reader.return?.()
})

it('rejects foreign and duplicate agent frames without publishing partial state', async () => {
  for (const frame of [
    { kind: 'baseline', entries: [fake.entry, fake.entry] },
    { kind: 'remove', key: brandString<AgentId>('foreign') },
  ] as const) {
    fake.adapter.catalog.mockImplementationOnce((_query, signal) => fake.catalog.read(signal, frame))
    expect(await catalog.list(query, live)).toEqual([])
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
    [{ login: 'required' }, 'oa/login-required'],
    [{ availability: 'disabled' }, 'oa/offline'],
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

it('records busy after dispatch as unknown-result without resending before timeline confirmation', async () => {
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'busy' })
  const receipt = await chat.send(ref, prompt, live)
  expect(receipt.status).toBe('unknown')
  expect(await chat.send(ref, prompt, live)).toEqual(receipt)
  expect(fake.channel.send).toHaveBeenCalledOnce()
  expect(store.state.sends).toMatchObject([{ id: ref.id, ...receipt }])
})

it('does not downgrade a user message confirmed before a late busy reply', async () => {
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
    id: brandString<ItemId>('item'), turn: brandString<TurnId>('turn'),
    item: { kind: 'update', update: {
      sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: 'sent' },
    } },
  } })
  await update
  gate.reject({ code: 'busy' })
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
  const reserved = { input, proposedId: ref.id }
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
    bind(state, { ...adapter, presentation: 'embedded' }, session('reassigned'), reserved)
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
    id: brandString<ItemId>('row'), turn: brandString<TurnId>('turn'),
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
  const local = provider('local', 'embedded')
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
  fake.sessions.push({ kind: 'upsert', entry: fake.session('stale') })
  await vi.waitFor(() => { expect(change).toHaveBeenCalledOnce() })
  await read.return?.()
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
  expect(await list).toEqual([])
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

it('reports a timeout while creation is pending and never guesses presentation', async () => {
  const delayed = Promise.withResolvers<NativeSession>()
  fake.adapter.create.mockReturnValueOnce(delayed.promise)
  const pending = chat.create(fake.input, live)
  await vi.waitFor(() => { expect(fake.adapter.create).toHaveBeenCalledOnce() })
  const id = fake.adapter.create.mock.calls[0]![0].proposedId
  await expect(host.resolve({ hostId, id }, AbortSignal.timeout(10))).rejects.toMatchObject({ code: 'oa/timeout' })
  delayed.resolve(fake.session(id))
  await pending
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
  expect(await catalog.list(query, live)).toEqual([fake.entry])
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
