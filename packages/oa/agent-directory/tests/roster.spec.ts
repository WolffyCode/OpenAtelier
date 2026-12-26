import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentId, MessageId, OperationId, RequestId, TaskId } from '@openatelier/agent-contracts/public'
import type { SessionChannel } from '@openatelier/agent-contracts/host'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { IndexStore } from '../src/index-store.ts'
import { Catalog, Conversations, Index } from '../src/remote.ts'
import { Roster, type AgentConfig, type AgentStanding } from '../src/roster.ts'
import { hostId, prompt, provider, query } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

const live = new AbortController().signal
let root: string
let ctx: Context
let store: IndexStore
let host: DirectoryHost
let catalog: Catalog
let index: Index
let chat: Conversations

/** Starts the directory over the same stored index with these agents configured. */
async function start(
  agents: AgentConfig[], standings: Readonly<Record<string, AgentStanding>> = {},
  formerSuppliers: Readonly<Record<string, Readonly<Record<string, string>>>> = {},
) {
  ctx = new Context()
  store = await IndexStore.open(root, hostId)
  const roster = new Roster(agents, { standings: () => standings, formerSuppliers: () => formerSuppliers })
  host = new DirectoryHost(store, roster, 500, vi.fn(), memoryExtensions().extensions)
  catalog = new Catalog(ctx, host)
  index = new Index(ctx, host)
  chat = new Conversations(ctx, host)
}
const agent = (id: string): AgentConfig => ({ id, label: 'Agent ' + id, icon: id })

async function stop() {
  await host.close()
  await ctx.fiber.dispose()
}

beforeEach((context) => { root = isolation(context).env.OA_DATA_ROOT })
afterEach(stop)

it('lists exactly the configured agents in order, and says which one nothing here can run', async () => {
  await start([agent('second'), agent('gone'), agent('off'), agent('remote')], { gone: 'removed', off: 'off' }, { remote: { 'glm-1': 'GLM' } })
  const fake = provider()
  fake.adapter.catalog.mockImplementation((_query, signal) => fake.catalog.read(signal, { kind: 'baseline', entries: [fake.entry] }))
  const unlisted = provider('unlisted')
  host.register(fake.adapter)
  host.register(unlisted.adapter)
  host.register(provider('off').adapter)
  host.register(provider('gone').adapter)
  expect(await catalog.list(query, live)).toMatchObject([
    { id: 'second', label: 'Agent second', icon: 'second', order: 0, availability: 'not-connected', capabilities: [] },
    { id: 'gone', label: 'Agent gone', order: 1, removed: true, availability: 'not-connected', capabilities: [] },
    { id: 'off', order: 2, unlisted: true },
    { id: 'remote', label: 'Agent remote', icon: 'remote', order: 3, availability: 'ready', capabilities: ['create'], formerSuppliers: { 'glm-1': 'GLM' } },
  ])
  for (const id of ['unlisted', 'off', 'gone', 'second']) {
    await expect(chat.create({ ...fake.input, agentId: brandString<AgentId>(id) }, live)).rejects.toMatchObject({ code: 'oa/not-found' })
  }
  expect(unlisted.adapter.create).not.toHaveBeenCalled()
})

it('keeps the Sessions of an agent that is removed or no longer served, says why, and serves them again later', async () => {
  await start([agent('remote')])
  const fake = provider()
  const release = host.register(fake.adapter)
  const other = provider('other')
  const ref = await chat.create(fake.input, live)
  const [served] = await index.list(query, live)
  expect(served).toMatchObject({ ref, reachable: true })
  expect(served?.actions).toContain('send')
  release()
  const [unserved] = await index.list(query, live)
  expect(unserved).toMatchObject({ ref, problem: 'agent-not-connected', reachable: false, actions: [] })
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/offline' })
  await stop()

  await start([agent('remote'), agent('other')], { remote: 'removed' })
  host.register(fake.adapter)
  host.register(other.adapter)
  const [removed] = await index.list(query, live)
  expect(removed).toMatchObject({ ref, problem: 'agent-removed', reachable: true })
  expect(removed?.actions).toContain('follow')
  expect(removed?.actions).not.toContain('send')
  await expect(chat.send(ref, prompt, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  expect(await chat.create({ ...other.input, operationId: brandString<OperationId>('other') }, live)).toMatchObject({ hostId })
  await stop()

  // Turned off, it goes on as before.
  await start([agent('remote')], { remote: 'off' })
  host.register(fake.adapter)
  const again = (await index.list(query, live)).find(row => row.ref.id === ref.id)
  expect(again).toMatchObject({ ref, reachable: true })
  expect(again).not.toHaveProperty('problem')
  expect(await chat.send(ref, prompt, live)).toMatchObject({ status: 'accepted' })
})

it('names the message whose delivery is unknown until it is settled', async () => {
  await start([agent('remote')])
  const fake = provider()
  host.register(fake.adapter)
  const ref = await chat.create(fake.input, live)
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  await chat.send(ref, prompt, live)
  expect(await index.list(query, live)).toMatchObject([{ undelivered: prompt.operationId }])
  await chat.send(ref, prompt, live)
  expect((await index.list(query, live))[0]).not.toHaveProperty('undelivered')
})

it('asks the provider what became of a message, and frees the Session once it is known not to have arrived', async () => {
  await start([agent('remote')])
  const fake = provider()
  const reconcile = vi.fn<NonNullable<SessionChannel['reconcile']>>()
  const open = (value: string) => ({ ...fake.session(value), actions: [...fake.session(value).actions, 'reconcile' as const] })
  fake.adapter.create.mockImplementation(({ proposedId }) => Promise.resolve(open(proposedId)))
  host.register({ ...fake.adapter, channel: { ...fake.channel, reconcile } })
  const ref = await chat.create(fake.input, live)
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [open(ref.id)] }))
  await expect(chat.reconcile(ref, prompt.operationId, live)).rejects.toMatchObject({ code: 'oa/not-found' })
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  await chat.send(ref, prompt, live)
  const next = { ...prompt, operationId: brandString<OperationId>('next') }
  for (const outcome of ['unknown', 'not-delivered'] as const) {
    await expect(chat.send(ref, next, live)).rejects.toMatchObject({ code: 'oa/busy' })
    reconcile.mockResolvedValueOnce(outcome)
    expect(await chat.reconcile(ref, prompt.operationId, live)).toBe(outcome)
  }
  fake.channel.send.mockRejectedValueOnce({ code: 'timeout' })
  await chat.send(ref, next, live)
  expect(reconcile.mock.calls.map(([, id]) => id)).toHaveLength(2)
  reconcile.mockResolvedValueOnce('accepted')
  expect(await chat.reconcile(ref, next.operationId, live)).toBe('accepted')
  // Known by now, so the provider is not asked again.
  expect(await chat.reconcile(ref, next.operationId, live)).toBe('accepted')
  expect(reconcile).toHaveBeenCalledTimes(3)
  expect((await index.list(query, live))[0]).not.toHaveProperty('undelivered')
})

it('waits for a message on its way before another window is told that it did not arrive', async () => {
  await start([agent('remote')])
  const fake = provider()
  const reconcile = vi.fn<NonNullable<SessionChannel['reconcile']>>(() => Promise.resolve('not-delivered'))
  const open = (value: string) => ({ ...fake.session(value), actions: [...fake.session(value).actions, 'reconcile' as const] })
  fake.adapter.create.mockImplementation(({ proposedId }) => Promise.resolve(open(proposedId)))
  host.register({ ...fake.adapter, channel: { ...fake.channel, reconcile } })
  const ref = await chat.create(fake.input, live)
  const arrival = Promise.withResolvers<undefined>()
  fake.channel.send.mockImplementationOnce(async (_native, { operationId }, messageId) => {
    await arrival.promise
    return { operationId, messageId, status: 'accepted' }
  })
  const sent = chat.send(ref, prompt, live)
  await vi.waitFor(() => { expect(fake.channel.send).toHaveBeenCalledOnce() })
  const told = chat.reconcile(ref, prompt.operationId, live)
  arrival.resolve(undefined)
  expect(await sent).toMatchObject({ status: 'accepted' })
  expect(await told).toBe('accepted')
  expect(reconcile).not.toHaveBeenCalled()
})

it('refuses an action the Session does not report, and one the provider has no method for', async () => {
  await start([agent('remote')])
  const fake = provider()
  host.register(fake.adapter)
  const ref = await chat.create(fake.input, live)
  await expect(chat.configure(ref, { configId: 'model', value: 'selected' }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  const offering = { ...fake.session(ref.id), updatedAt: 20, actions: ['configure', 'follow-task', 'rewind-files'] as const }
  fake.adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: [offering] }))
  await index.list(query, live)
  await expect(chat.configure(ref, { configId: 'model', value: 'selected' }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  await expect(chat.rewind(ref, { to: brandString<MessageId>('message'), scope: 'both' }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  await expect(chat.followTask(ref, brandString<TaskId>('task'), undefined, live)[Symbol.asyncIterator]().next()).rejects.toMatchObject({ code: 'oa/unsupported' })
  const configure = vi.fn(() => Promise.resolve([]))
  Object.assign(fake.channel, { configure })
  expect(await chat.configure(ref, { configId: 'model', value: 'selected' }, live)).toEqual([])
  expect(configure).toHaveBeenCalledWith(offering.native, { configId: 'model', value: 'selected' }, expect.any(AbortSignal))
  await expect(catalog.commands({ ...query, agentId: fake.entry.id }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  await expect(chat.respond(ref, brandString<RequestId>('r'), { kind: 'permission', optionId: 'x' }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
  await expect(chat.create({ ...fake.input, operationId: brandString<OperationId>('fork'), origin: { ref } }, live)).rejects.toMatchObject({ code: 'oa/unsupported' })
})
