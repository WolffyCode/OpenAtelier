/** Sessions that go on from another conversation: one of this directory, or one an agent made elsewhere. */
import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, NativeSession } from '@openatelier/agent-contracts/host'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { ImportableSession, MessageId, OperationId, SessionRef, SupplierId } from '@openatelier/agent-contracts/public'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import type { EarlierStore } from '../src/earlier-texts.ts'
import { IndexStore } from '../src/index-store.ts'
import { Conversations, Index } from '../src/remote.ts'
import { hostId, provider, query, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

const live = new AbortController().signal
const operation = (name: string) => brandString<OperationId>(name)
const until = brandString<MessageId>('m1')
let root: string
let host: DirectoryHost
let ctx: Context
let chat: Conversations
let index: Index
let earlier: EarlierStore
let trusted: string[]
/** Every Session made, which outlive the Host. */
let sessions: NativeSession[]

const fails = (code: string) => expect.objectContaining({ code: `oa/${code}` }) as Error

/** Registers an agent whose Sessions can do what is named. */
function agent(name: string, able: { session?: 'fork'; agent?: 'carry-in' } = {}, more: Partial<AgentProvider> = {}) {
  const fake = provider(name)
  const { entry, adapter, session } = fake
  adapter.catalog.mockImplementation((_query, signal) => fake.catalog.read(signal, {
    kind: 'baseline', entries: [{ ...entry, capabilities: ['create', ...able.agent ? [able.agent] : []] }],
  }))
  adapter.create.mockImplementation(({ proposedId, input }) => {
    const { actions, ...rest } = session(proposedId)
    const made = { ...rest, cwd: input.cwd, actions: [...actions, ...able.session ? [able.session] : []] }
    sessions.push(made)
    return Promise.resolve(made)
  })
  const own = () => sessions.filter(({ agentId }) => agentId === entry.id)
  adapter.sessions.mockImplementation(signal => fake.sessions.read(signal, { kind: 'baseline', entries: own() }))
  host.register({ ...adapter, ...more })
  return fake
}
const originOf = (fake: ReturnType<typeof provider>) => fake.adapter.create.mock.lastCall?.[0].resources.origin

async function start() {
  const { extensions } = memoryExtensions()
  ;({ earlier } = extensions)
  host = new DirectoryHost(await IndexStore.open(join(root, 'desktop'), hostId), roster, 500, vi.fn(), extensions)
  ctx = new Context()
  chat = new Conversations(ctx, host)
  index = new Index(ctx, host)
}
async function stop() {
  await host.close()
  await ctx.fiber.dispose()
}
beforeEach(async (context) => {
  root = realpathSync(isolation(context).root)
  trusted = []
  sessions = []
  await start()
})
afterEach(stop)

it('goes on from its own conversation with a fork, from another agent\'s with its text, and remembers from where', async () => {
  const one = agent('remote', { session: 'fork' })
  const two = agent('other', { agent: 'carry-in' })
  const plain = agent('extra')
  const builtin = provider('builtin', 'embedded')
  host.register(builtin.adapter)
  const ref = await chat.create(one.input, live)
  const continued = (fake: ReturnType<typeof provider>, name: string, origin: { ref: SessionRef; until?: MessageId }) => (
    chat.create({ ...fake.input, operationId: operation(name), origin }, live)
  )
  const fork = await continued(one, 'fork', { ref, until })
  expect(originOf(one)).toEqual({ kind: 'session', native: one.session(ref.id).native, until })
  await continued(two, 'carry', { ref })
  expect(originOf(two)).toEqual({ kind: 'session', native: one.session(ref.id).native })
  const origins = async () => new Map((await index.list({ hostId }, live)).map(session => [session.ref.id, session.origin]))
  expect((await origins()).get(fork.id)).toEqual({ ref, until })
  expect((await origins()).get(ref.id)).toBeUndefined()
  const other = await chat.create({ ...two.input, operationId: operation('other') }, live)
  await expect(continued(plain, 'no carry', { ref })).rejects.toThrow(fails('unsupported'))
  await expect(continued(two, 'no fork', { ref: other })).rejects.toThrow(fails('unsupported'))
  await expect(continued(two, 'builtin', { ref: await chat.create({ ...builtin.input, operationId: operation('builtin session') }, live) })).rejects.toThrow(fails('unsupported'))
  await expect(continued(two, 'gone', { ref: { ...ref, id: brandString<OaSessionId>('gone') } })).rejects.toThrow(fails('not-found'))
  await stop()
  await start()
  agent('remote', { session: 'fork' })
  expect((await index.list({ hostId }, live)).find(session => session.ref.id === fork.id)?.origin).toEqual({ ref, until })
})

it('drops the earlier conversation of a Session that was not made or is gone, and of none at all once an agent is back', async () => {
  const one = agent('remote', { session: 'fork' })
  const ref = await chat.create(one.input, live)
  const make = one.adapter.create.getMockImplementation()!
  const ids: OaSessionId[] = []
  const fork = (name: string, code?: string) => {
    one.adapter.create.mockImplementationOnce(async (request, signal) => {
      ids.push(request.proposedId)
      await earlier.keep(request.proposedId, name)
      if (code) throw Object.assign(new Error(name), { code })
      return make(request, signal)
    })
    return chat.create({ ...one.input, operationId: operation(name), origin: { ref } }, live)
  }
  const kept = () => Promise.all(ids.map(id => earlier.read(id)))
  await fork('made')
  await expect(fork('refused', 'invalid')).rejects.toThrow(fails('invalid'))
  // It may have been made after all.
  await expect(fork('unknown', 'unknown-result')).rejects.toThrow(fails('unknown-result'))
  expect(await kept()).toEqual(['made', undefined, 'unknown'])
  sessions = sessions.filter(({ claimedId }) => claimedId !== ids[0])
  await stop()
  const before = earlier
  await start()
  for (const [index, name] of ['made', 'refused', 'unknown'].entries()) await earlier.keep(ids[index]!, name)
  expect(earlier).not.toBe(before)
  agent('remote', { session: 'fork' })
  await index.list({ hostId }, live)
  await vi.waitFor(async () => { expect(await kept()).toEqual([undefined, undefined, 'unknown']) })
})

it('takes over a Session made elsewhere once its directory is trusted, and only once', async () => {
  const cwd = join(root, 'repo')
  mkdirSync(cwd)
  const made: ImportableSession = { agentId: provider().input.agentId, key: 'k1', title: 'Fix', cwd, updatedAt: 5 }
  const importable = vi.fn<NonNullable<AgentProvider['importable']>>().mockResolvedValue([made])
  const inspectDirectory = () => Promise.resolve({ trusted, runs: [], plugins: [], widens: [], unreadable: [], layers: [] })
  const one = agent('remote', {}, { importable, inspectDirectory })
  const later = { ...made, agentId: provider('other').input.agentId, key: 'k2', updatedAt: 9 }
  agent('other', {}, { importable: () => Promise.resolve([later]) })
  agent('extra', {}, { importable: () => Promise.reject(new Error('broken')) })
  agent('slow')
  expect(await index.importable({ hostId }, live)).toEqual([later, made])
  expect(await index.importable({ hostId, agentId: made.agentId, cwd }, live)).toEqual([made])
  expect(importable.mock.lastCall?.[0]).toEqual({ hostId, agentId: 'remote', cwd })
  const input = { hostId, agentId: made.agentId, operationId: operation('import'), key: 'k1' }
  await expect(index.import(input, live)).rejects.toThrow(fails('untrusted'))
  await expect(index.import({ ...input, key: 'gone' }, live)).rejects.toThrow(fails('not-found'))
  trusted = [cwd]
  const ref = await index.import(input, live)
  expect(originOf(one)).toEqual({ kind: 'import', key: 'k1' })
  // Once taken over it is not listed any more, and the same request still finds its Session.
  importable.mockResolvedValue([])
  expect(await index.import(input, live)).toEqual(ref)
  expect(one.adapter.create).toHaveBeenCalledOnce()
  expect((await index.list(query, live)).length + (await index.list({ hostId, cwd }, live)).length).toBe(1)
})

it('takes a Session over on the connection it is listed with', async () => {
  const cwd = join(root, 'repo')
  mkdirSync(cwd)
  trusted = [cwd]
  const supplierId = brandString<SupplierId>('work')
  const made: ImportableSession = { agentId: provider().input.agentId, key: 'k1', title: 'Fix', cwd, updatedAt: 5, supplierId }
  const inspectDirectory = vi.fn(() => Promise.resolve({ trusted, runs: [], plugins: [], widens: [], unreadable: [], layers: [] }))
  const one = agent('remote', {}, { importable: () => Promise.resolve([made]), inspectDirectory })
  const input = { hostId, agentId: made.agentId, operationId: operation('import'), key: 'k1' }
  await expect(index.import(input, live)).rejects.toThrow(fails('not-found'))
  await index.import({ ...input, operationId: operation('import-2'), supplierId }, live)
  expect(one.adapter.create.mock.lastCall?.[0].input).toMatchObject({ supplierId })
  expect((inspectDirectory.mock.lastCall as unknown[] | undefined)?.[1]).toBe('work')
})

it('gives an open Session a further directory only once it is trusted', async () => {
  const more = join(root, 'more')
  mkdirSync(more)
  const addDirectory = vi.fn().mockResolvedValue(undefined)
  const fake = provider()
  const nothing = { runs: [], plugins: [], widens: [], unreadable: [], layers: [] }
  const inspectDirectory = () => Promise.resolve({ trusted: [...trusted, query.cwd], ...nothing })
  fake.adapter.create.mockImplementation(({ proposedId }) => (
    Promise.resolve({ ...fake.session(proposedId), actions: ['add-directory'] })
  ))
  host.register({ ...fake.adapter, inspectDirectory, channel: { ...fake.channel, addDirectory } })
  const ref = await chat.create(fake.input, live)
  await expect(chat.addDirectory(ref, more, live)).rejects.toThrow(fails('untrusted'))
  trusted = [more, '/']
  await expect(chat.addDirectory(ref, '/', live)).rejects.toThrow(fails('invalid'))
  await chat.addDirectory(ref, more, live)
  expect(addDirectory.mock.calls.map(([, path]) => path as string)).toEqual([more])
})
