/** Messages waiting for a turn to end: none is lost, none is sent twice, and one goes out per turn. */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionChannel } from '@openatelier/agent-contracts/host'
import type {
  ConversationFrame, Cursor, ItemId, MessageId, OperationId, PromptBlock, SendReceipt, SessionRef, SessionState, TurnId,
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
const report = vi.fn()
/** Long enough that no case but the ones about it comes to a second try. */
const patient = 30_000
const picture = { type: 'image', mimeType: 'image/png', data: Buffer.from('picture').toString('base64') } as const

let root: string
let store: IndexStore
let host: DirectoryHost
let fake: ReturnType<typeof provider>
let ref: SessionRef

async function start(retryMs = patient): Promise<void> {
  store = await IndexStore.open(root, hostId)
  host = new DirectoryHost(store, roster, retryMs, report, memoryExtensions().extensions)
  host.register(fake.adapter)
}

async function restart(retryMs?: number): Promise<void> {
  await host.close()
  await start(retryMs)
}

beforeEach(async (context) => {
  root = isolation(context).env.OA_DATA_ROOT
  fake = provider()
  await start()
  ref = await host.create(fake.input, live)
  // A turn runs, so what is to wait does.
  fake.channel.send.mockRejectedValueOnce(failure('busy'))
})
afterEach(async () => {
  await host.close()
  report.mockClear()
})

const text = (value: string): PromptBlock => ({ type: 'text', text: value })
const inputOf = (name: string, more: readonly PromptBlock[] = []) => (
  { operationId: brandString<OperationId>(name), prompt: [text(name), ...more] }
)
const queue = (name: string, more?: readonly PromptBlock[]) => host.send(ref, { ...inputOf(name, more), whenBusy: 'queue' }, live)
const waiting = () => store.state.queues.flatMap(({ items }) => items.map(({ operationId }) => String(operationId)))
const isPaused = () => store.state.queues[0]?.paused === true
/** What the agent was given, in order, without the message it refused at first. */
const given = () => fake.channel.send.mock.calls.slice(1).map(([, { operationId }]) => String(operationId))
const revision = () => store.state.queues[0]?.revision ?? 0

const push = (state: SessionState) => { fake.conversation.push({ cursor, kind: 'state', state }) }
const begins = (name = 'turn') => { push({ turn: { id: brandString<TurnId>(name) } }) }
const ends = () => { push({ turn: null }) }
const watched = () => vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
/** Long enough for a message that must not go out to have gone out. */
const quiet = () => new Promise((resolve) => { setTimeout(resolve, 30) })

async function turnEnds(count: number): Promise<void> {
  ends()
  await vi.waitFor(() => { expect(given()).toHaveLength(count) })
  await vi.waitFor(() => { expect(store.state.sends.some(({ status }) => status === 'unknown')).toBe(false) })
}

/** What a reader of the conversation is shown. */
async function shown(): Promise<SessionState> {
  const leaving = new AbortController()
  const frames: AsyncIterator<ConversationFrame, unknown> = host.follow(ref, undefined, leaving.signal)[Symbol.asyncIterator]()
  const first = frames.next()
  await vi.waitFor(() => { expect(fake.conversation.size).toBeGreaterThan(waiting().length > 0 ? 1 : 0) })
  fake.conversation.push({ cursor, kind: 'baseline', page: { rows: [], pending: [], hasEarlier: false, state: {} } })
  const { value, done } = await first
  leaving.abort()
  await frames.return?.()
  return done !== true && value.kind === 'baseline' ? value.page.state : {}
}

it('sends at once what is to wait while no turn runs, and never tells the agent of a queue', async () => {
  fake.channel.send.mockReset().mockImplementation(async (_, { operationId }, messageId) => ({ operationId, messageId, status: 'accepted' }))
  expect((await queue('now')).status).toBe('accepted')
  expect(waiting()).toEqual([])
  expect(fake.channel.send.mock.calls[0]?.[1]).toEqual(inputOf('now'))
})

it('stores a message once before it says that it waits, whoever sends it again', async () => {
  const receipt = await queue('one')
  expect(JSON.parse(readFileSync(join(root, 'oa/contract/index.json'), 'utf8'))).toMatchObject({ queues: [{ items: [{ operationId: 'one' }] }] })
  expect(await queue('one')).toEqual(receipt)
  await expect(host.send(ref, { ...inputOf('one', [text('other')]), whenBusy: 'queue' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  // Another window that lost the receipt learns that it is kept.
  expect(await host.reconcile(ref, brandString<OperationId>('one'), live)).toBe('accepted')
  expect(waiting()).toEqual(['one'])
})

it('sends one per turn in the order the user gave them, however often the end of a turn is told', async () => {
  for (const name of ['one', 'two', 'three']) await queue(name)
  const [, , last] = store.state.queues[0]!.items
  await host.changeQueue(ref, { kind: 'move', messageId: last!.messageId, to: 0, revision: revision() }, live)
  expect(waiting()).toEqual(['three', 'one', 'two'])
  await watched()
  ends()
  ends()
  await turnEnds(1)
  await quiet()
  expect(given()).toEqual(['three'])
  begins()
  await turnEnds(2)
  begins()
  await turnEnds(3)
  expect(given()).toEqual(['three', 'one', 'two'])
  expect(waiting()).toEqual([])
  expect(store.state.sends.map(({ status }) => status)).toEqual(['accepted', 'accepted', 'accepted'])
})

it('refuses a place chosen in an order that changed, and takes back only the message that was meant', async () => {
  const one = await queue('one')
  const two = await queue('two')
  const seen = revision()
  await host.changeQueue(ref, { kind: 'move', messageId: two.messageId, to: 0, revision: seen }, live)
  await expect(host.changeQueue(ref, { kind: 'move', messageId: two.messageId, to: 1, revision: seen }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  for (const to of [-1, 2, 0.5]) {
    await expect(host.changeQueue(ref, { kind: 'move', messageId: two.messageId, to, revision: revision() }, live)).rejects.toMatchObject({ code: 'oa/invalid' })
  }
  await host.changeQueue(ref, { kind: 'remove', messageId: one.messageId }, live)
  await expect(host.changeQueue(ref, { kind: 'remove', messageId: one.messageId }, live)).rejects.toMatchObject({ code: 'oa/stale' })
  expect(waiting()).toEqual(['two'])
})

it('keeps the one being sent where it is until the agent answered', async () => {
  const one = await queue('one')
  const two = await queue('two')
  const answer = Promise.withResolvers<SendReceipt>()
  fake.channel.send.mockReturnValueOnce(answer.promise)
  await watched()
  ends()
  await vi.waitFor(() => { expect(given()).toEqual(['one']) })
  const { queue: rows } = await shown()
  expect(rows?.map(({ isSending, isUnclear }) => [isSending, isUnclear])).toEqual([[true, undefined], [undefined, undefined]])
  const refusedChanges = [
    { kind: 'remove', messageId: one.messageId }, { kind: 'steer', messageId: one.messageId },
    { kind: 'move', messageId: two.messageId, to: 0, revision: revision() },
  ] as const
  for (const change of refusedChanges) await expect(host.changeQueue(ref, change, live)).rejects.toMatchObject({ code: 'oa/stale' })
  answer.resolve({ operationId: brandString<OperationId>('one'), messageId: one.messageId, status: 'accepted' })
  await vi.waitFor(() => { expect(waiting()).toEqual(['two']) })
})

it('stops at a message without an answer, never sends it again by itself, and goes on once it is known to have arrived', async () => {
  const one = await queue('one')
  await queue('two')
  fake.channel.send.mockResolvedValueOnce({ operationId: brandString<OperationId>('one'), messageId: one.messageId, status: 'unknown' })
  await watched()
  ends()
  await vi.waitFor(async () => { expect((await shown()).queue?.[0]?.isUnclear).toBe(true) })
  ends()
  await restart()
  await watched()
  ends()
  await quiet()
  expect(given()).toEqual(['one'])
  expect(waiting()).toEqual(['one', 'two'])
  const channel: Partial<SessionChannel> = fake.channel
  channel.reconcile = vi.fn().mockResolvedValue('accepted')
  fake.created[0] = { ...fake.created[0]!, actions: [...fake.created[0]!.actions, 'reconcile'] }
  await restart()
  await host.listSessions({ hostId }, live)
  expect(await host.reconcile(ref, brandString<OperationId>('one'), live)).toBe('accepted')
  expect(waiting()).toEqual(['two'])
  await watched()
  begins()
  await turnEnds(2)
  expect(given()).toEqual(['one', 'two'])
})

it('keeps a message known not to have arrived, and leaves sending it again to the user', async () => {
  const one = await queue('one')
  fake.channel.send.mockResolvedValueOnce({ operationId: brandString<OperationId>('one'), messageId: one.messageId, status: 'unknown' })
  await watched()
  ends()
  await vi.waitFor(() => { expect(store.state.sends).toHaveLength(1) })
  await quiet()
  await host.operations.forget(ref.id, one.messageId)
  ends()
  await quiet()
  expect([given(), waiting(), isPaused()]).toEqual([['one'], ['one'], true])
  await host.changeQueue(ref, { kind: 'steer', messageId: one.messageId }, live)
  expect([given(), waiting()]).toEqual([['one', 'one'], []])
  // The same message under the same id, so an agent that has it after all answers from its receipt.
  expect(new Set(fake.channel.send.mock.calls.slice(1).map(([, , id]) => id))).toEqual(new Set([one.messageId]))
})

it('holds what waits before it stops a turn, over a restart too, until the user sends something', async () => {
  await queue('one')
  await watched()
  fake.channel.cancel.mockImplementationOnce(async () => {
    expect(isPaused()).toBe(true)
    ends()
  })
  await host.cancel(ref, live)
  await restart()
  await watched()
  ends()
  await quiet()
  expect(given()).toEqual([])
  expect((await shown()).queueHeld).toBe(true)
  // One the agent refuses lets nothing go on.
  fake.channel.send.mockRejectedValueOnce(failure('login-required'))
  await expect(host.send(ref, inputOf('refused'), live)).rejects.toMatchObject({ code: 'oa/login-required' })
  await quiet()
  expect(isPaused()).toBe(true)
  await queue('mine')
  expect(isPaused()).toBe(false)
  ends()
  await quiet()
  expect(given()).toEqual(['refused', 'mine'])
  begins()
  await turnEnds(3)
  expect(given()).toEqual(['refused', 'mine', 'one'])
})

it('stops the turn and holds what waits when that cannot be stored, and stores it once it can', async () => {
  await restart(20)
  await queue('one')
  await watched()
  begins()
  const update = vi.spyOn(store, 'update').mockRejectedValue(failure('storage'))
  await host.cancel(ref, live)
  expect(fake.channel.cancel).toHaveBeenCalledOnce()
  ends()
  await quiet()
  expect([given(), isPaused(), (await shown()).queueHeld]).toEqual([[], false, true])
  update.mockRestore()
  await vi.waitFor(() => { expect(isPaused()).toBe(true) })
  await restart(20)
  await watched()
  ends()
  await quiet()
  expect([given(), waiting()]).toEqual([[], ['one']])
})

it.each([
  ['a waiting message sent now', 'steer', ['one'], ['two']], ['a message of their own', 'send', ['mine'], ['one', 'two']],
] as const)('stays held when the user stops again before the agent answered %s', async (_name, what, sent, left) => {
  const one = await queue('one')
  await queue('two')
  await watched()
  await host.cancel(ref, live)
  ends()
  const answer = Promise.withResolvers<undefined>()
  fake.channel.send.mockImplementationOnce(async (_, { operationId }, messageId) => {
    await answer.promise
    return { operationId, messageId, status: 'accepted' }
  })
  const sending = what === 'steer'
    ? host.changeQueue(ref, { kind: 'steer', messageId: one.messageId }, live)
    : host.send(ref, inputOf('mine'), live)
  await vi.waitFor(() => { expect(given()).toEqual(sent) })
  begins()
  await host.cancel(ref, live)
  ends()
  answer.resolve(undefined)
  await sending
  await quiet()
  expect([given(), waiting(), isPaused()]).toEqual([sent, left, true])
})

it('goes on after a turn that ended before the agent had said it took the message', async () => {
  const one = await queue('one')
  await queue('two')
  await queue('three')
  await host.cancel(ref, live)
  await watched()
  ends()
  fake.channel.send.mockImplementation(async (_, { operationId }, messageId) => {
    begins(String(operationId))
    ends()
    await quiet()
    return { operationId, messageId, status: 'accepted' }
  })
  await host.changeQueue(ref, { kind: 'steer', messageId: one.messageId }, live)
  await vi.waitFor(() => { expect(given()).toEqual(['one', 'two', 'three']) })
  await vi.waitFor(() => { expect(waiting()).toEqual([]) })
})

it('lets what waits go on after a stop that was never stored, once the user sends something', async () => {
  await queue('one')
  await watched()
  begins()
  vi.spyOn(store, 'update').mockRejectedValueOnce(failure('storage'))
  await host.cancel(ref, live)
  ends()
  await quiet()
  expect(given()).toEqual([])
  await queue('mine')
  expect((await shown()).queueHeld).toBe(false)
  begins()
  await turnEnds(2)
  expect([given(), isPaused()]).toEqual([['mine', 'one'], false])
})

it('holds the rest when the agent refuses a message, says why, and tries the same one when the user goes on', async () => {
  const one = await queue('one')
  await queue('two')
  fake.channel.send.mockRejectedValueOnce(failure('login-required'))
  await watched()
  ends()
  await vi.waitFor(() => { expect(isPaused()).toBe(true) })
  expect(await shown()).toMatchObject({ queueHeld: true, queueProblem: 'login-required' })
  expect(waiting()).toEqual(['one', 'two'])
  await host.changeQueue(ref, { kind: 'steer', messageId: one.messageId }, live)
  expect(waiting()).toEqual(['two'])
  expect((await shown()).queueProblem).toBeUndefined()
})

it('keeps images as files of their own, shared and only as long as a message waits with them', async () => {
  const images = () => readdirSync(join(root, 'oa/contract/queue-images'))
  const one = await queue('one', [picture])
  const two = await queue('two', [picture])
  expect(images()).toHaveLength(1)
  expect(readFileSync(join(root, 'oa/contract/index.json'), 'utf8')).not.toContain(picture.data)
  const link = (await shown()).queue?.[0]?.prompt[1]
  expect(link).toMatchObject({ type: 'resource_link', mimeType: 'image/png' })
  expect(await host.image(ref, link?.type === 'resource_link' ? link.uri : '', live)).toEqual(picture)
  await host.changeQueue(ref, { kind: 'remove', messageId: one.messageId }, live)
  expect(images()).toHaveLength(1)
  await restart()
  await watched()
  await turnEnds(1)
  expect(fake.channel.send.mock.lastCall?.[1].prompt).toEqual([text('two'), picture])
  expect(fake.channel.send.mock.lastCall?.[2]).toBe(two.messageId)
  await vi.waitFor(() => { expect(images()).toEqual([]) })
})

it('sends no message without the image that belongs to it', async () => {
  await queue('one', [picture])
  const directory = join(root, 'oa/contract/queue-images')
  for (const damage of [(path: string) => { writeFileSync(path, 'other') }, (path: string) => { rmSync(path) }]) {
    damage(join(directory, readdirSync(directory)[0]!))
    await restart()
    await watched()
    ends()
    await vi.waitFor(() => { expect(store.state.queues[0]?.problem).toBe('storage') })
    expect([given(), waiting()]).toEqual([[], ['one']])
  }
})

it('says that a message does not wait when it cannot be stored, and leaves nothing of it', async () => {
  expect(store.state.bindings[0]?.actions).toContain('send')
  await queue('first')
  const stage = store.stage.bind(store)
  vi.spyOn(store, 'stage').mockImplementationOnce(async (prompt) => {
    await stage(prompt)
    throw failure('storage')
  })
  await expect(queue('one', [picture])).rejects.toMatchObject({ code: 'oa/storage' })
  await expect(queue('two', [{ ...picture, data: '' }])).rejects.toMatchObject({ code: 'oa/invalid' })
  expect(waiting()).toEqual(['first'])
  expect(readdirSync(join(root, 'oa/contract/queue-images'))).toEqual([])
})

it('tries again after a turn it never saw, and when the agent was busy or could not be followed', async () => {
  const soon = 40
  await queue('one')
  await queue('two')
  fake.channel.follow.mockImplementationOnce(() => { throw failure('offline') })
  await restart(soon)
  await watched()
  fake.channel.send.mockRejectedValueOnce(failure('busy'))
  ends()
  await vi.waitFor(() => { expect(waiting()).toEqual([]) }, { timeout: 5_000 })
  expect([given(), isPaused()]).toEqual([['one', 'one', 'two'], false])
})

it('puts no message into a turn that waits for the user, whose request would count as refused', async () => {
  const one = await queue('one')
  fake.created[0] = { ...fake.created[0]!, status: 'needs-input', actions: [...fake.created[0]!.actions, 'steer'] }
  await restart()
  await host.listSessions({ hostId }, live)
  await expect(host.changeQueue(ref, { kind: 'steer', messageId: one.messageId }, live)).rejects.toMatchObject({ code: 'oa/busy' })
  expect([given(), waiting()]).toEqual([[], ['one']])
})

/** Has the index busy with other work, so what the user does and the end of the turn meet behind it. */
function busyIndex(): () => void {
  const gate = Promise.withResolvers<undefined>()
  void store.update(async () => { await gate.promise })
  return () => { gate.resolve(undefined) }
}

const settled = (action: Promise<unknown>) => action.then(() => 'done', (error: unknown) => (error as { code: string }).code)

it.each([
  ['taken back', 'remove', []], ['moved to the front', 'move', ['two']], ['held by a stop', 'stop', []],
] as const)('sends nothing the user changed just as the turn ended: %s', async (_name, what, sent) => {
  const one = await queue('one')
  const two = what === 'move' ? await queue('two') : one
  await watched()
  begins()
  const go = busyIndex()
  const changes = {
    remove: () => host.changeQueue(ref, { kind: 'remove', messageId: one.messageId }, live),
    move: () => host.changeQueue(ref, { kind: 'move', messageId: two.messageId, to: 0, revision: revision() }, live),
    stop: () => host.cancel(ref, live),
  }
  const changed = settled(changes[what]())
  ends()
  await quiet()
  go()
  expect(await changed).toBe('done')
  await vi.waitFor(() => { expect(given()).toEqual(sent) })
  await quiet()
  expect(given()).toEqual(sent)
})

it('either takes a message back or sends it now when two windows ask for both', async () => {
  const { messageId } = await queue('one')
  await watched()
  begins()
  const answers = await Promise.all([
    settled(host.changeQueue(ref, { kind: 'remove', messageId }, live)), settled(host.changeQueue(ref, { kind: 'steer', messageId }, live)),
  ])
  expect(answers.toSorted()).toEqual(['done', 'oa/stale'])
  expect(given()).toEqual(answers[1] === 'done' ? ['one'] : [])
})

it('tells a window that asks again of a message without an answer, and gives it to the agent no second time', async () => {
  const { messageId } = await queue('one')
  fake.channel.send.mockResolvedValueOnce({ operationId: brandString<OperationId>('one'), messageId, status: 'unknown' })
  await watched()
  ends()
  await vi.waitFor(() => { expect(given()).toEqual(['one']) })
  await quiet()
  expect(await queue('one')).toEqual({ operationId: 'one', messageId, status: 'unknown' })
  expect(given()).toEqual(['one'])
})

it('holds what waits when the index was damaged, since a message sent last may be missing there', async () => {
  await queue('one')
  await queue('two')
  await host.close()
  writeFileSync(join(root, 'oa/contract/index.json'), '{')
  await start()
  await watched()
  ends()
  await quiet()
  expect([waiting(), isPaused(), given()]).toEqual([['one'], true, []])
})

it('hands the agent at once what it takes during a turn, such as a command about the turn', async () => {
  await queue('one')
  const channel: Partial<SessionChannel> = fake.channel
  channel.joinsTurn = prompt => prompt.some(block => block.type === 'text' && block.text === '/pause')
  await queue('/pause')
  expect([given(), waiting()]).toEqual([['/pause'], ['one']])
})

it('takes a message shown in the conversation as arrived, though its answer was lost', async () => {
  const one = await queue('one')
  await queue('two')
  fake.channel.send.mockResolvedValueOnce({ operationId: brandString<OperationId>('one'), messageId: one.messageId, status: 'unknown' })
  await watched()
  ends()
  await vi.waitFor(() => { expect(store.state.sends).toHaveLength(1) })
  fake.conversation.push({ cursor, kind: 'upsert', row: {
    id: brandString<ItemId>('1'), turn: brandString<TurnId>('1'), order: 1,
    item: { kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId: brandString<MessageId>(one.messageId), content: { type: 'text', text: 'one' } } },
  } })
  await vi.waitFor(() => { expect(waiting()).toEqual(['two']) })
  await turnEnds(2)
  expect(given()).toEqual(['one', 'two'])
})

it('keeps the sender through queue delivery, confirmation and reading a message after restart', async () => {
  const child = await host.create({ ...fake.input, operationId: brandString<OperationId>('child'), parent: ref }, live)
  const input = { ...inputOf('result'), whenBusy: 'queue' as const, from: child }
  const { messageId } = await host.send(ref, input, live)
  expect(store.state.queues[0]?.items[0]?.from).toEqual(child)
  await restart()
  await watched()
  await turnEnds(1)
  await restart()
  await expect(host.send(ref, { ...inputOf('result'), whenBusy: 'queue' }, live)).rejects.toMatchObject({ code: 'oa/conflict' })
  const row = {
    id: brandString<ItemId>('row'), turn: brandString<TurnId>('turn'), order: 1,
    item: { kind: 'update', update: { sessionUpdate: 'user_message_chunk', messageId, content: text('result') } },
  } as const
  const end = new AbortController()
  const frames = host.follow(ref, undefined, end.signal)[Symbol.asyncIterator]()
  const first = frames.next()
  await vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
  fake.conversation.push({ cursor, kind: 'baseline', page: { rows: [row], pending: [], hasEarlier: false, state: {} } })
  expect((await first).value).toMatchObject({ page: { rows: [{ item: { update: { from: child } } }] } })
  fake.conversation.push({ cursor, kind: 'upsert', row })
  expect((await frames.next()).value).toMatchObject({ row: { item: { update: { from: child } } } })
  end.abort()
  await frames.return?.()
})

it('holds a child update while the parent is offline, and releases it once after a user send', async () => {
  const source = provider('other')
  host.register(source.adapter)
  const child = await host.create({ ...source.input, operationId: brandString<OperationId>('child'), parent: ref }, live)
  fake.channel.send.mockReset().mockImplementation((_native, request, messageId) =>
    Promise.resolve({ messageId, operationId: request.operationId, status: 'accepted' }))
  await store.update((state) => { state.bindings[0]!.reachable = false })
  const update = { ...inputOf('result'), whenBusy: 'queue' as const, from: child }
  await host.send(ref, update, live)
  expect(isPaused()).toBe(true)
  expect(waiting()).toEqual(['result'])
  expect(fake.channel.send).not.toHaveBeenCalled()
  await store.update((state) => { state.bindings[0]!.reachable = true })
  await host.send(ref, inputOf('continue'), live)
  expect(isPaused()).toBe(false)
  await vi.waitFor(() => { expect(fake.conversation.size).toBe(1) })
  begins()
  await turnEnds(1)
  expect(waiting()).toEqual([])
})
