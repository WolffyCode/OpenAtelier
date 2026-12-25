/** A conversation that goes on with another agent stays the same one, whoever tells of it first, and moves only with a message. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { AgentProvider, NativeSession, SessionChannel } from '@openatelier/agent-contracts/host'
import type {
  ConversationFrame, Cursor, Destination, OperationId, Segment, SegmentId, SessionRef, SessionState, SupplierId, TurnId, WhenBusy,
} from '@openatelier/agent-contracts/public'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isolation } from '../../../../openatelier/tests/0311/isolation.ts'
import { DirectoryHost } from '../src/directory.ts'
import { failure } from '../src/failures.ts'
import { IndexStore } from '../src/index-store.ts'
import { hostId, provider, roster } from './provider.ts'
import { memoryExtensions } from './support/extensions.ts'

const live = new AbortController().signal
const cursor = brandString<Cursor>('c')
const official = brandString<SupplierId>('official')

let root: string
let store: IndexStore
let host: DirectoryHost
let first: ReturnType<typeof provider>
let second: ReturnType<typeof provider>
let ref: SessionRef
let to: Destination
const moveHere = vi.fn<NonNullable<SessionChannel['moveHere']>>()

/** The Session as a provider tells it once it has been with so many agents. */
function sessionAt(fake: ReturnType<typeof provider>, parts: number, past = fake): NativeSession {
  const segments = Array.from({ length: parts }, (_, index): Segment => ({
    id: brandString<SegmentId>(`${ref.id}/${String(index)}`), agentId: (index === parts - 1 ? fake : past).input.agentId,
    suppliers: [{ supplierId: official, since: index }],
    ...index === parts - 1 ? {} : { endedAt: index + 1, records: { keys: [`part-${String(index)}`], places: { HOME_OF_AGENT: '/then' } } },
  }))
  return { ...fake.session(ref.id), actions: ['send', 'follow', 'move', 'queue'], updatedAt: 10 + parts, segments }
}

async function start(): Promise<void> {
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 30_000, vi.fn(), memoryExtensions().extensions)
  host.register(first.adapter)
  host.register({ ...second.adapter, channel: { ...second.channel, moveHere } })
  // Providers tell of their Sessions for as long as somebody has the list open.
  const list = host.followSessions({ hostId }, live)[Symbol.asyncIterator]()
  await list.next()
}

beforeEach(async (context) => {
  root = isolation(context).env.OA_DATA_ROOT
  first = provider('remote')
  second = provider('other')
  await start()
  ref = await host.create(first.input, live)
  await vi.waitFor(() => { expect([first.sessions.size, second.sessions.size]).toEqual([1, 1]) })
  first.sessions.push({ kind: 'upsert', entry: sessionAt(first, 1) })
  to = { agentId: second.input.agentId, supplierId: official, modelId: 'selected', modeId: 'selected' }
  moveHere.mockReset().mockImplementation((_native, { operationId }, _move, messageId) => (
    Promise.resolve({ receipt: { messageId, operationId, status: 'accepted' }, session: sessionAt(second, 2) })
  ))
  await vi.waitFor(async () => { expect((await entry()).actions).toContain('move') })
})
afterEach(() => host.close())

const inputOf = (name: string) => ({ operationId: brandString<OperationId>(name), prompt: [{ type: 'text', text: name } as const] })
const send = (name: string, where?: Destination, whenBusy?: WhenBusy) => (
  host.send(ref, { ...inputOf(name), ...where ? { to: where } : {}, ...whenBusy ? { whenBusy } : {} }, live)
)
const entry = async () => (await host.listSessions({ hostId }, live)).find(({ ref: { id } }) => id === ref.id)!
const waiting = () => store.state.queues.flatMap(({ items }) => items.map(({ operationId }) => String(operationId)))
const push = (fake: ReturnType<typeof provider>, state: SessionState) => { fake.conversation.push({ cursor, kind: 'state', state }) }

it('is the same conversation with the other agent, which every later message goes to, also after a restart', async () => {
  await send('go on', to)
  expect(moveHere.mock.calls[0]?.[2]).toEqual({ from: first.input.agentId, to })
  expect(await entry()).toMatchObject({ agentId: second.input.agentId, segments: [{ endedAt: 1 }, {}] })
  await send('and on')
  expect([first.channel.send.mock.calls.length, second.channel.send.mock.calls.length]).toEqual([0, 1])
  second.created.push(sessionAt(second, 2))
  first.created.length = 0
  await host.close()
  await start()
  await vi.waitFor(async () => { expect(await entry()).toMatchObject({ reachable: true, agentId: second.input.agentId }) })
  expect(await host.listSessions({ hostId }, live)).toHaveLength(1)
})

it('takes the word of the agent it went to, whichever tells first, and no late one of the agent it left', async () => {
  second.sessions.push({ kind: 'upsert', entry: sessionAt(second, 2) })
  await vi.waitFor(async () => { expect((await entry()).agentId).toBe(second.input.agentId) })
  first.sessions.push({ kind: 'upsert', entry: { ...sessionAt(first, 1), updatedAt: 99, title: 'late' } })
  first.sessions.push({ kind: 'remove', key: first.session(ref.id).native })
  second.sessions.push({ kind: 'upsert', entry: { ...sessionAt(second, 2), updatedAt: 50, title: 'now' } })
  await vi.waitFor(async () => { expect(await entry()).toMatchObject({ agentId: second.input.agentId, title: 'now' }) })
})

it('has an open window go on with the other agent, from its own baseline', async () => {
  const frames = host.follow(ref, undefined, live)[Symbol.asyncIterator]()
  const next = async () => (await frames.next()).value as ConversationFrame
  const baseline = { cursor, kind: 'baseline', page: { rows: [], pending: [], hasEarlier: false, state: {} } } as const
  const before = next()
  await vi.waitFor(() => { expect(first.conversation.size).toBe(1) })
  first.conversation.push(baseline)
  expect((await before).kind).toBe('baseline')
  const after = next()
  await send('go on', to)
  await vi.waitFor(() => { expect(second.conversation.size).toBe(1) })
  expect(first.conversation.size).toBe(0)
  second.conversation.push(baseline)
  expect((await after).kind).toBe('baseline')
  await frames.return?.()
})

it('stays where it is when it could not move, and says why', async () => {
  moveHere.mockRejectedValueOnce(failure('not-switched'))
  await expect(send('go on', to)).rejects.toMatchObject({ details: { code: 'not-switched' } })
  expect((await entry()).agentId).toBe(first.input.agentId)
  await send('stay')
  expect(first.channel.send).toHaveBeenCalledOnce()
})

it('does not move into a running turn, nor to an agent that is not there or cannot take it', async () => {
  await expect(send('now', to, 'steer')).rejects.toMatchObject({ code: 'oa/invalid' })
  const nobody = brandString<Destination['agentId']>('extra')
  await expect(send('nobody', { ...to, agentId: nobody })).rejects.toMatchObject({ code: 'oa/unsupported' })
  // The first one has no way to take a conversation in.
  await expect(send('back', { ...to, agentId: first.input.agentId })).rejects.toMatchObject({ code: 'oa/unsupported' })
  expect(moveHere).not.toHaveBeenCalled()
})

it('keeps where a waiting message goes, moves with it once the turn ends, and never when it is taken back', async () => {
  moveHere.mockRejectedValueOnce(failure('busy'))
  await send('moves', to, 'queue')
  const { messageId } = await send('taken back', to, 'queue')
  expect(waiting()).toEqual(['moves', 'taken back'])
  expect(store.state.queues[0]?.items[0]?.to).toEqual(to)
  expect((await entry()).agentId).toBe(first.input.agentId)
  await host.changeQueue(ref, { kind: 'remove', messageId }, live)
  await vi.waitFor(() => { expect(first.conversation.size).toBe(1) })
  push(first, { turn: { id: brandString<TurnId>('turn') } })
  push(first, { turn: null })
  await vi.waitFor(async () => { expect((await entry()).agentId).toBe(second.input.agentId) })
  expect(moveHere.mock.calls.map(([, { operationId }]) => operationId)).toEqual(['moves', 'moves'])
  await vi.waitFor(() => { expect(waiting()).toEqual([]) })
})

it('holds a waiting message that could not move, with what waits after it', async () => {
  moveHere.mockRejectedValueOnce(failure('busy')).mockRejectedValueOnce(failure('not-switched'))
  await send('moves', to, 'queue')
  await send('after it', undefined, 'queue')
  await vi.waitFor(() => { expect(first.conversation.size).toBe(1) })
  push(first, { turn: { id: brandString<TurnId>('turn') } })
  push(first, { turn: null })
  await vi.waitFor(() => { expect(store.state.queues[0]).toMatchObject({ paused: true }) })
  expect(waiting()).toEqual(['moves', 'after it'])
  expect([(await entry()).agentId, first.channel.send.mock.calls.length]).toEqual([first.input.agentId, 0])
})

it('has each part read by its own agent, from what the directory keeps, and tells nobody else where that is', async () => {
  const read = async (id: string) => {
    const batches = []
    for await (const { mark } of host.calls(ref, brandString<SegmentId>(id), 'before', live)) batches.push(mark)
    return batches
  }
  const reading = (name: string) => vi.fn<NonNullable<AgentProvider['calls']>>(async function* () {
    yield await Promise.resolve({ calls: [], mark: name })
  })
  const [past, now] = [reading('first'), reading('second')]
  await host.close()
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, 30_000, vi.fn(), memoryExtensions().extensions)
  second.created.push(sessionAt(second, 2, first))
  const leaveFirst = host.register({ ...first.adapter, calls: past })
  const leaveSecond = host.register({ ...second.adapter, calls: now })
  await vi.waitFor(async () => { expect((await entry()).agentId).toBe(second.input.agentId) })
  expect(JSON.stringify(await entry())).not.toContain('part-0')
  expect(await read(`${ref.id}/0`)).toEqual(['first'])
  expect(past.mock.calls[0]?.slice(0, 2)).toEqual([
    { kind: 'segment', records: { keys: ['part-0'], places: { HOME_OF_AGENT: '/then' } }, endedAt: 1 }, 'before',
  ])
  expect(await read(`${ref.id}/1`)).toEqual(['second'])
  expect(now.mock.calls[0]?.[0]).toEqual({ kind: 'session', native: second.session(ref.id).native })
  await expect(read(`${ref.id}/2`)).rejects.toMatchObject({ details: { code: 'not-found' } })
  // One that is away holds up only its own part.
  leaveSecond()
  expect(await read(`${ref.id}/0`)).toEqual(['first'])
  await expect(read(`${ref.id}/1`)).rejects.toMatchObject({ details: { code: 'offline' } })
  leaveFirst()
  await expect(read(`${ref.id}/0`)).rejects.toMatchObject({ details: { code: 'offline' } })
})
