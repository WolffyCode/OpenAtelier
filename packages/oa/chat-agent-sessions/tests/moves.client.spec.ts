// @vitest-environment jsdom
/** A conversation that its next message takes to somebody else: only then, only once, and not at all when that fails. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  AgentEntry, AgentId, Destination, MessageId, SessionEntry, SessionState, SupplierId,
} from '@openatelier/agent-contracts/public'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { PlannedMoves } from '../src/client/directory/moves.ts'
import { inboxOf } from '../src/client/directory/queue.ts'
import { AgentSessions } from '../src/client/source.ts'
import { interleaved, Signals } from '../src/client/transcript/signals.ts'
import { entryOf, feed, hostId, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const codex = brandString<AgentId>('codex')
const own = brandString<SupplierId>('own')
const to: Destination = { agentId: codex, supplierId: own, modelId: 'sol', modeId: 'ask' }
const waiting = brandString<MessageId>('m1')
const queued = (more: object = {}): SessionState => ({
  turn: null, queue: [{ messageId: waiting, prompt: [{ type: 'text', text: 'and the other one' }], queuedAt: 1, to }], queueRevision: 1, ...more,
})

function planned() {
  const facts = { entry: entryOf(['send', 'move']) as SessionEntry | undefined, states: new Map<typeof sessionId, SessionState>(), isSignedOut: false }
  const moves = new PlannedMoves({ entryOf: () => facts.entry, states: () => facts.states, isSignedOut: () => facts.isSignedOut })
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
  moves.arrive(sessionId)
  expect(now()).toBeUndefined()
})

it('sends nothing to somebody who is not signed in, and is ready again once they are, without sending', () => {
  const { facts, moves, now } = planned()
  facts.isSignedOut = true
  moves.plan(sessionId, to)
  expect(moves.leave(sessionId)).toBe('failed')
  expect(now()).toEqual({ to, phase: 'failed', isSignedOut: true })
  facts.isSignedOut = false
  moves.refresh()
  expect(now()).toEqual({ to, phase: 'chosen' })
})

it('tells of the message that waits for the turn to end, and that it did not take the conversation away', () => {
  const { facts, moves, now } = planned()
  moves.plan(sessionId, to)
  moves.leave(sessionId)
  facts.states.set(sessionId, queued())
  moves.arrive(sessionId)
  expect(now()).toEqual({ to, phase: 'waiting', waiting })
  // The user stopped the turn, and with it what was to follow.
  facts.states.set(sessionId, queued({ queueHeld: true }))
  moves.refresh()
  expect(now()).toEqual({ to, phase: 'chosen', waiting })
  facts.states.set(sessionId, queued({ queueHeld: true, queueProblem: 'oa/not-switched' }))
  moves.refresh()
  expect(now()).toEqual({ to, phase: 'failed', waiting })
  facts.states.clear()
  moves.refresh()
  expect(now()).toBeUndefined()
})

it('has the composer show the message that waits to take the conversation away, and the strip the others', () => {
  const other = { messageId: brandString<MessageId>('m2'), prompt: [], queuedAt: 2 }
  expect(inboxOf([...queued().queue ?? [], other], () => undefined)).toMatchObject({ shownElsewhere: [waiting] })
})

const inputs: AgentEntry['inputs'] = { prompt: { image: true }, images: { mediaTypes: ['image/png'], maxCount: 1, maxBytes: 3 }, mcp: {}, plugins: [] }

function setup() {
  const composer = { draft: '', phase: 'plain', attachmentIds: [] as string[] }
  const setQueuesOnly = vi.fn()
  const takeBackQueued = vi.fn(() => Promise.resolve('taken'))
  const scope = scopeWith({
    sessions: { binding: () => ({ ctx: {} }) },
    conversation: {
      takeBackQueued,
      input: { for: () => ({ state: { getSnapshot: () => composer }, setQueuesOnly }), requestDraftInitialization: vi.fn() },
    },
  })
  const agent: AgentEntry = {
    hostId, id: codex, label: 'Codex', order: 0, availability: 'ready', login: 'unknown', inputs, suppliers: [], modes: [], defaults: {}, capabilities: [],
  }
  const sessions = new AgentSessions(scope.ctx, hostId, () => {}, translate, () => agent, (_id, seen) => seen)
  onTestFinished(() => { sessions.moves.dispose() })
  sessions.update([entryOf(['send', 'follow', 'queue', 'steer', 'move'])])
  const send = (id: string) => sessions.session.prompt({
    sessionId, requestId: brandString<SessionRequestId>(id), content: [{ type: 'text', text: 'hi' }], mode: 'steer',
  }, new AbortController().signal)
  const sent = () => scope.conversation.send.mock.calls.map(([, input]) => input as { to?: Destination; whenBusy?: string })
  return { ...scope, sessions, send, sent, takeBackQueued, setQueuesOnly, now: () => sessions.moves.current.getSnapshot().get(sessionId) }
}

beforeEach(() => { localStorage.clear() })

it('has one message take the conversation there, after the turn that runs', async () => {
  const { sessions, conversation, send, sent } = setup()
  conversation.send.mockImplementation(() => succeeded({ messageId: 'm1', status: 'accepted' }))
  sessions.moves.plan(sessionId, to)
  expect(await send('r1')).toMatchObject({ ok: true })
  await send('r2')
  expect(sent().map(({ to: destination, whenBusy }) => [destination, whenBusy])).toEqual([[to, 'queue'], [undefined, 'steer']])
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

it('puts a message back into the composer that was held back when the turn was stopped, still for the other one', async () => {
  const { sessions, conversation, takeBackQueued, setQueuesOnly, now } = setup()
  const frames = feed()
  conversation.follow.mockImplementation((_ref: unknown, _from: unknown, signal: AbortSignal) => frames.read(signal))
  const leaving = new AbortController()
  const follow = sessions.session.follow({ address: { kind: 'session', sessionId } }, leaving.signal)[Symbol.asyncIterator]()
  frames.push({ cursor: '1' as never, kind: 'baseline', page: { state: queued(), rows: [], pending: [], hasEarlier: false } })
  await follow.next()
  expect(now()?.phase).toBe('waiting')
  // Nothing that is sent meanwhile joins the turn either.
  expect(setQueuesOnly).toHaveBeenLastCalledWith(true)
  expect(takeBackQueued).not.toHaveBeenCalled()
  void follow.next()
  await Promise.resolve()
  await vi.waitFor(() => {
    frames.push({ cursor: '2' as never, kind: 'state', state: queued({ queueHeld: true }) })
    expect(takeBackQueued).toHaveBeenCalledOnce()
  })
  await vi.waitFor(() => { expect(now()).toEqual({ to, phase: 'chosen' }) })
  leaving.abort()
})

it.each([['edit', to], ['stay', undefined]] as const)('takes a waiting message back into the composer to %s', async (how, destination) => {
  const { sessions, takeBackQueued, now } = setup()
  sessions.states.set(sessionId, queued())
  sessions.moves.refresh()
  await sessions.changeWaiting(sessionId, how)
  expect(takeBackQueued).toHaveBeenCalledOnce()
  sessions.states.set(sessionId, { turn: null })
  sessions.moves.refresh()
  expect(now()?.to).toEqual(destination)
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
