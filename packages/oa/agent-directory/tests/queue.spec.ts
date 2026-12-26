/** The queue is the agent's daemon's: the directory passes on what it is asked, and shows it with Sessions and images it knows. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NativeId, SessionChannel } from '@openatelier/agent-contracts/host'
import type { ConversationFrame, Cursor, MessageId, OperationId, QueuedMessage, SessionRef } from '@openatelier/agent-contracts/public'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { failure } from '../src/failures.ts'
import { IndexStore } from '../src/index-store.ts'
import { hostId, provider, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

const live = new AbortController().signal
const cursor = brandString<Cursor>('c')
const one = brandString<MessageId>('one')
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

let root: string
let store: IndexStore
let host: DirectoryHost
let fake: ReturnType<typeof provider>
let ref: SessionRef
const withdraw = vi.fn<NonNullable<SessionChannel['withdraw']>>()
const promote = vi.fn<NonNullable<SessionChannel['promote']>>()

async function start(): Promise<void> {
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 30_000, vi.fn(), memoryExtensions().extensions)
  host.register({ ...fake.adapter, channel: { ...fake.channel, withdraw, promote } })
}

beforeEach(async (context) => {
  root = isolation(context).env.OA_DATA_ROOT
  fake = provider()
  withdraw.mockReset()
  promote.mockReset()
  await start()
  ref = await host.create(fake.input, live)
  // Providers tell of their Sessions for as long as somebody has the list open.
  await host.followSessions({ hostId }, live)[Symbol.asyncIterator]().next()
  await vi.waitFor(() => { expect(fake.sessions.size).toBe(1) })
  fake.sessions.push({ kind: 'upsert', entry: { ...fake.session(ref.id), actions: ['send', 'follow', 'queue', 'cancel'] } })
  await vi.waitFor(async () => { expect((await host.listSessions({ hostId }, live))[0]?.actions).toContain('queue') })
})
afterEach(() => host.close())

const input = { operationId: brandString<OperationId>('send'), prompt: [{ type: 'text', text: 'later' } as const], whenBusy: 'queue' as const }
/** The picture where the daemon keeps it. */
function kept(name = 'picture.png') {
  const directory = join(root, 'uploads')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, name), picture)
  return { type: 'resource_link', uri: pathToFileURL(join(directory, name)).href, name, mimeType: 'image/png' } as const
}

it('hands on a message that is to wait as it is, says that it waits, and keeps nothing of it', async () => {
  fake.channel.send.mockImplementationOnce(async (_, { operationId }, messageId) => ({ operationId, messageId, status: 'accepted', isQueued: true }))
  expect(await host.send(ref, input, live)).toMatchObject({ status: 'accepted', isQueued: true })
  expect(fake.channel.send.mock.calls[0]?.[1]).toEqual(input)
  expect(readFileSync(join(root, 'oa/contract/index.json'), 'utf8')).not.toContain('later')
  // Another try of it is answered without the agent.
  expect(await host.send(ref, input, live)).toMatchObject({ status: 'accepted' })
  expect(fake.channel.send).toHaveBeenCalledOnce()
})

it('reads an index that still has a queue of an earlier version without it', async () => {
  await host.close()
  const path = join(root, 'oa/contract/index.json')
  const before = JSON.parse(readFileSync(path, 'utf8')) as object
  writeFileSync(path, JSON.stringify({ ...before, queues: [{ id: ref.id, revision: 1, paused: false, items: [{ operationId: 'old' }] }] }))
  await start()
  expect(Object.keys(store.state)).not.toContain('queues')
  expect(store.state.bindings.map(({ id }) => id)).toEqual([ref.id])
})

it('shows what waits with the Sessions and pictures it knows, gives one back whole, and refuses one that is gone', async () => {
  const other = await host.create({ ...fake.input, operationId: brandString<OperationId>('other') }, live)
  const known = store.state.bindings.find(({ id }) => id === other.id)?.native.id
  const image = kept()
  const from = (sender: NativeId | string | undefined) => ({ kind: 'agent' as const, event: 'finished' as const, title: 'Helper', ...sender === undefined ? {} : { sender } })
  const waiting: QueuedMessage = { messageId: one, queuedAt: 1, prompt: [{ type: 'text', text: 'look' }, image], from: from(known) }
  const queue: QueuedMessage[] = [waiting, { messageId: brandString<MessageId>('two'), queuedAt: 2, prompt: [], from: from('of-another-daemon') }]
  const frames: AsyncIterator<ConversationFrame, unknown> = host.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const opened = frames.next()
  await vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
  fake.conversation.push({ cursor, kind: 'baseline', page: { rows: [], pending: [], hasEarlier: false, state: { queue, queueHeld: true } } })
  const { value } = await opened as { value: Extract<ConversationFrame, { kind: 'baseline' }> }
  expect(value.page.state).toMatchObject({ queueHeld: true, queue: [{ from: { session: other } }, {}] })
  expect(value.page.state.queue?.map(({ from: sender }) => sender)).toEqual([
    { kind: 'agent', event: 'finished', title: 'Helper', session: other }, { kind: 'agent', event: 'finished', title: 'Helper' },
  ])
  const content = { type: 'image', mimeType: 'image/png', data: picture.toString('base64') }
  expect(await host.image(ref, image.uri, live)).toEqual(content)
  withdraw.mockResolvedValueOnce(waiting)
  expect((await host.withdraw(ref, one, live)).prompt).toEqual([{ type: 'text', text: 'look' }, content])
  // Its words are not lost with a picture that cannot be read any more.
  const gone = { ...image, uri: `${image.uri}.gone` }
  withdraw.mockResolvedValueOnce({ ...waiting, prompt: [{ type: 'text', text: 'look' }, gone] })
  expect((await host.withdraw(ref, one, live)).prompt).toEqual([{ type: 'text', text: 'look' }, gone])
  withdraw.mockRejectedValueOnce(failure('stale'))
  await expect(host.withdraw(ref, one, live)).rejects.toMatchObject({ code: 'oa/stale' })
  await frames.return?.()
})

it('has one sent now the way it is asked, and leaves what waits to the daemon when a turn is stopped', async () => {
  promote.mockResolvedValueOnce([one])
  expect(await host.promote(ref, one, 'interrupt', live)).toEqual([one])
  expect(promote.mock.calls[0]?.slice(1, 3)).toEqual([one, 'interrupt'])
  await host.cancel(ref, live)
  expect(fake.channel.cancel).toHaveBeenCalledOnce()
})
