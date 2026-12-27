// @vitest-environment jsdom
/** A conversation that its next message takes to somebody else: only then, only once, and not at all when that fails. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MessageId as StripItemId } from '@deepseek-ai/dsh-llm/types'
import type {
  AgentEntry, AgentId, Destination, SessionEntry, SupplierId, WhenBusy,
} from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { PlannedMoves } from '../src/client/directory/moves.ts'
import { sendMoving } from '../src/client/directory/moving-message.ts'
import { AgentSessions } from '../src/client/source.ts'
import { interleaved, Signals } from '../src/client/transcript/signals.ts'
import { busyEnterOf, entryOf, hostId, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const codex = brandString<AgentId>('codex')
const own = brandString<SupplierId>('own')
const to: Destination = { agentId: codex, supplierId: own, modelId: 'sol', modeId: 'ask' }
const waiting = brandString<StripItemId>('m1')

function planned() {
  const facts = { entry: entryOf(['send', 'move']) as SessionEntry | undefined }
  const moves = new PlannedMoves({ entryOf: () => facts.entry })
  onTestFinished(() => { moves.dispose() })
  return { facts, moves, now: () => moves.current.getSnapshot().get(sessionId) }
}

it('keeps the choice until a message takes the conversation there', () => {
  const { facts, moves, now } = planned()
  moves.plan(sessionId, to)
  expect(now()).toEqual({ to, phase: 'chosen' })
  expect(moves.leave(sessionId)).toEqual(to)
  expect(now()?.phase).toBe('leaving')
  // The next one does not take it there once more.
  expect(moves.leave(sessionId)).toBeUndefined()
  facts.entry = entryOf(['send', 'move'], { agentId: codex, supplierId: own })
  moves.refresh()
  expect(now()).toBeUndefined()
})

it('gives the choice to a message that waits, and keeps one made since for the next', () => {
  const { moves, now } = planned()
  moves.plan(sessionId, to)
  moves.leave(sessionId)
  moves.waits(sessionId)
  expect(now()).toBeUndefined()
  moves.plan(sessionId, to)
  moves.leave(sessionId)
  const other = { ...to, modelId: 'luna' }
  moves.plan(sessionId, other)
  moves.waits(sessionId)
  moves.fail(sessionId, to, 'It did not start')
  moves.stay(sessionId, to)
  expect(now()).toEqual({ to: other, phase: 'chosen' })
})

const inputs: AgentEntry['inputs'] = { prompt: { image: true }, images: { mediaTypes: ['image/png'], maxCount: 1, maxBytes: 3 }, mcp: {}, plugins: [] }

const image = { type: 'image', data: 'AQID', mimeType: 'image/png' }

function setup({ behavior = 'steer', status = 'running' }: { behavior?: WhenBusy; status?: SessionEntry['status'] } = {}) {
  const composer = createSnapshotStore({ phase: 'plain' })
  const initialize = vi.fn((_binding: unknown, _options: unknown) => composer.getSnapshot().phase === 'plain' ? 'applied' : 'blocked')
  const takeAttachments = vi.fn((_binding: unknown, _attachments: readonly File[]) => true)
  const scope = scopeWith({
    sessions: { binding: () => ({ ctx: {}, sessionId }) },
    conversation: {
      createDrafts: (_session: unknown, files: readonly File[]) => files, takeAttachments,
      input: { for: () => ({ state: composer, focus: () => {} }), requestDraftInitialization: initialize },
    },
  })
  const agent: AgentEntry = {
    hostId, id: codex, label: 'Codex', order: 0, availability: 'ready', inputs, suppliers: [], modes: [], defaults: {}, capabilities: [],
  }
  const sessions = new AgentSessions(scope.ctx, hostId, () => {}, translate, () => agent, busyEnterOf(behavior))
  onTestFinished(() => { sessions.moves.dispose() })
  sessions.list.update([entryOf(['send', 'follow', 'queue', 'steer', 'interrupt', 'move'], { status })])
  const send = (id: string, mode: 'queue' | 'steer' = 'steer') => sessions.session.prompt({
    sessionId, requestId: brandString<SessionRequestId>(id), content: [{ type: 'text', text: 'hi' }], mode,
  }, new AbortController().signal)
  const sent = () => scope.conversation.send.mock.calls.map(([, input]) => input as { to?: Destination; whenBusy?: string })
  return {
    ...scope, sessions, send, sent, composer, initialize, takeAttachments, now: () => sessions.moves.current.getSnapshot().get(sessionId),
  }
}

beforeEach(() => { localStorage.clear() })

it('has one message take the conversation there, after the turn that runs', async () => {
  const { sessions, conversation, send, sent, now } = setup()
  conversation.send.mockImplementation(() => succeeded({ messageId: 'm1', status: 'accepted', isQueued: true }))
  sessions.moves.plan(sessionId, to)
  expect(await send('r1')).toMatchObject({ ok: true })
  expect(now()).toBeUndefined()
  await send('r2')
  expect(sent().map(({ to: destination, whenBusy }) => [destination, whenBusy])).toEqual([[to, 'queue'], [undefined, 'steer']])
})

it('moves at once where no turn runs', async () => {
  const { sessions, conversation, send, sent } = setup({ status: 'idle' })
  conversation.send.mockImplementation(() => succeeded({ messageId: 'm1', status: 'accepted' }))
  sessions.moves.plan(sessionId, to)
  await send('r1', 'queue')
  // At rest DSH's composer queues whatever it sends, and that is no wish of the user.
  await send('r2', 'queue')
  expect(sent().map(({ to: destination, whenBusy }) => [destination, whenBusy])).toEqual([[to, undefined], [undefined, 'steer']])
})

it.each([
  ['steer', 'idle', ['steer', 'steer']],
  ['interrupt', 'idle', ['interrupt', 'interrupt']],
  ['queue', 'idle', ['queue', 'queue']],
  ['steer', 'running', ['steer', 'queue']],
  ['interrupt', 'running', ['interrupt', 'queue']],
  // DSH's composer sends plain Enter as `queue` for this one.
  ['queue', 'running', ['interrupt', 'queue']],
  ['queue', 'needs-input', ['interrupt', 'interrupt']],
  ['steer', 'needs-input', ['steer', 'queue']],
] as const)('sends what %s means for each Enter while %s', async (behavior, status, meant) => {
  const { conversation, send, sent } = setup({ behavior, status })
  conversation.send.mockImplementation(() => succeeded({ messageId: 'm1', status: 'accepted' }))
  await send('r1', 'steer')
  await send('r2', 'queue')
  expect(sent().map(({ whenBusy }) => whenBusy)).toEqual(meant)
})

it('leaves the conversation where it was when it could not move, and says why in the composer alone', async () => {
  const { sessions, conversation, send, now } = setup()
  conversation.send.mockResolvedValueOnce({
    ok: false, error: { isDSHRemoteError: true, code: 'oa/not-switched', message: 'It did not start', details: {} },
  })
  sessions.moves.plan(sessionId, to)
  expect(await send('r1')).toMatchObject({ ok: false, error: { message: '' } })
  expect(now()).toEqual({ phase: 'failed', to, reason: 'It did not start' })
  // An ordinary failure says nothing of where it goes: the next try takes it there.
  sessions.moves.plan(sessionId, to)
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  expect(await send('r2')).toMatchObject({ ok: false })
  expect(now()).toEqual({ to, phase: 'chosen' })
})

it('takes a waiting message back into the composer with its images and where it was to go', async () => {
  const { sessions, conversation, initialize, takeAttachments, composer, now } = setup()
  conversation.withdraw.mockReturnValue(succeeded({ messageId: 'm1', prompt: [{ type: 'text', text: 'and this' }, image], queuedAt: 1, to }))
  expect(await sessions.waiting.takeBack(sessionId, waiting)).toBe('taken')
  expect(initialize.mock.lastCall?.[1]).toEqual({ prompt: 'and this', whenDraftExists: 'replace', releaseAttachments: true })
  expect(takeAttachments.mock.lastCall?.[1].map(file => [file.type, file.size])).toEqual([['image/png', 3]])
  expect(now()).toEqual({ to, phase: 'chosen' })
  // The composer sends just then: nothing else holds the message, so it waits for that.
  composer.set({ phase: 'sending' })
  let isBack = false
  const again = sessions.waiting.takeBack(sessionId, waiting).then(() => { isBack = true })
  await vi.waitFor(() => { expect(initialize).toHaveBeenCalledTimes(2) })
  expect(isBack).toBe(false)
  composer.set({ phase: 'plain' })
  await again
  expect(initialize).toHaveLastReturnedWith('applied')
  // It is being sent already, and the composer stays as it is.
  conversation.withdraw.mockReturnValueOnce(refused('oa/stale'))
  expect(await sessions.waiting.takeBack(sessionId, waiting)).toBe('sent')
  expect(initialize).toHaveBeenCalledTimes(3)
})

it('has the message that moves a conversation wait in the queue alone, whatever Enter does otherwise', async () => {
  const prompt = vi.fn((_content: unknown, _mode: string, _signal: unknown, _request: unknown) => succeeded({ accepted: true }))
  const show = vi.fn()
  const beginSubmission = vi.fn((_input: { mode: string }) => ({ requestId: 'r1', show, abandon: () => {} }))
  const message = { text: 'and this', attachments: [], mode: 'steer' as const, signal: new AbortController().signal }
  const binding = { session: { prompt, beginSubmission } }
  expect(await sendMoving(binding as never, message)).toEqual({ kind: 'success' })
  expect(beginSubmission.mock.calls[0]?.[0].mode).toBe('queue')
  expect(show).toHaveBeenCalledOnce()
  expect(prompt).toHaveBeenCalledExactlyOnceWith([{ type: 'text', text: 'and this' }], 'queue', message.signal, 'r1')
  prompt.mockReturnValueOnce(refused('oa/offline') as never)
  expect(await sendMoving(binding as never, message)).toEqual({ kind: 'error' })
})

it('hears both what the Host and what this window says, until the Host has said all', async () => {
  const signals = new Signals<string>()
  const more = Promise.withResolvers<undefined>()
  async function* frames() {
    yield 1
    await more.promise
    yield 2
  }
  const told: unknown[] = []
  for await (const next of interleaved(frames(), signals)) {
    told.push(next)
    if ('frame' in next && next.frame === 1) signals.push('moving')
    if ('signal' in next) more.resolve(undefined)
  }
  expect(told).toEqual([{ frame: 1 }, { signal: 'moving' }, { frame: 2 }])
})
