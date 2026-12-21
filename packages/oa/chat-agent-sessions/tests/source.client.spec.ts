// @vitest-environment jsdom
/** The directory's Sessions as DSH reads them: catalog rows, what each of them takes, and the calls about one. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionFollowFrame, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ConversationItem, ItemId, MessageId, Row, TurnId } from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import { AgentSessions } from '../src/client/source.ts'
import { entryOf, feed, hostId, ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

const address = { kind: 'session' as const, sessionId }

function row(id: string, order: number, item: ConversationItem, turn = 'now'): Row {
  return { id: brandString<ItemId>(id), turn: brandString<TurnId>(turn), order, item }
}
const said = (id: string, order: number, turn: string, by: 'user' | 'agent' = 'agent') => row(id, order, { kind: 'update', update: {
  sessionUpdate: by === 'user' ? 'user_message_chunk' : 'agent_message_chunk', messageId: brandString<MessageId>(id),
  content: { type: 'text', text: id },
} }, turn)

async function windowOf(follow: AsyncIterator<SessionFollowFrame>) {
  const next: IteratorResult<SessionFollowFrame, unknown> = await follow.next()
  if (next.done === true || next.value.type !== 'snapshot') throw new Error('A window opens first')
  return next.value
}

function setup() {
  const scope = scopeWith({})
  const pending = vi.fn()
  const sessions = new AgentSessions(scope.ctx, hostId, pending, translate)
  return { ...scope, pending, sessions }
}

it('lists each Session with what it takes, and tells a row again only when something in it changed', () => {
  const { sessions } = setup()
  const idle = entryOf(['send', 'follow'])
  sessions.update([idle])
  const [first] = sessions.rows.getSnapshot()
  expect(first).toMatchObject({ sessionId, cwd: '/work', running: false, projections: { values: { title: 'Title' } } })
  expect([...sessions.grants.getSnapshot().get(sessionId) ?? []]).toEqual(['session/prompt'])
  sessions.update([idle])
  expect(sessions.rows.getSnapshot()[0]).toBe(first)
  sessions.update([entryOf(['send', 'cancel', 'rename'], { status: 'needs-input' })])
  const [second] = sessions.rows.getSnapshot()
  expect(second?.running).toBe(true)
  expect(second?.projections?.asOfSeq).toBeGreaterThan(first?.projections?.asOfSeq ?? Infinity)
  expect([...sessions.grants.getSnapshot().get(sessionId) ?? []]).toEqual(['session/prompt', 'session/cancel', 'session/rename'])
  sessions.update([])
  expect(sessions.owns(sessionId)).toBe(false)
})

it('keeps a Session just made until the index lists it, and lets it go with the index afterwards', () => {
  const { sessions } = setup()
  const { agentId } = entryOf([])
  expect(sessions.adopt(ref, { agentId }, '/work')).toBe(sessionId)
  sessions.update([])
  expect(sessions.owns(sessionId)).toBe(true)
  sessions.update([entryOf(['send'])])
  sessions.update([])
  expect(sessions.owns(sessionId)).toBe(false)
})

it('follows a conversation with its to-dos and requests, and loads the turns before it', async () => {
  const { sessions, conversation, pending } = setup()
  sessions.update([entryOf(['send', 'follow'])])
  const frames = feed()
  conversation.follow.mockImplementation((_ref: unknown, _from: unknown, signal: AbortSignal) => frames.read(signal))
  const plan = row('plan', 12, { kind: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'Read', priority: 'medium', status: 'completed' }] } })
  frames.push({ cursor: '1' as never, kind: 'baseline', page: {
    state: { turn: null }, rows: [said('ask', 10, 'now', 'user'), said('answer', 11, 'now'), plan], pending: [], hasEarlier: true,
  } })
  const leaving = new AbortController()
  const follow = sessions.session.follow({ address }, leaving.signal)[Symbol.asyncIterator]()
  const opened = await windowOf(follow)
  expect(opened.hasMore).toBe(true)
  expect(pending).toHaveBeenCalledWith(sessionId, ref, [])
  expect(sessions.rows.getSnapshot()[0]?.projections?.values).toMatchObject({ todos: [{ content: 'Read', status: 'completed' }] })

  conversation.earlier.mockReturnValueOnce(succeeded({ rows: [said('older', 1, 'before', 'user'), said('reply', 2, 'before')], hasEarlier: true }))
  const older = await sessions.session.page({ address })
  expect(conversation.earlier).toHaveBeenLastCalledWith(ref, 'ask', undefined)
  if (!older.ok) throw older.error
  const first = opened.records[0]
  expect(older.value.hasMore).toBe(true)
  expect(older.value.records.at(-1)).toMatchObject({ event: { type: 'turn/end', seq: (first?.type === 'event' ? first.event.seq : 0) - 1 } })
  // The next page goes on from the oldest row of this one, and the last one says so.
  conversation.earlier.mockReturnValueOnce(succeeded({ rows: [], hasEarlier: false }))
  expect(await sessions.session.page({ address })).toEqual({ ok: true, value: { records: [], hasMore: false } })
  expect(conversation.earlier).toHaveBeenLastCalledWith(ref, 'older', undefined)
  expect(await sessions.session.page({ address })).toEqual({ ok: true, value: { records: [], hasMore: false } })
  expect(conversation.earlier).toHaveBeenCalledTimes(2)
  leaving.abort()
  await follow.next()
})

it('opens a conversation without rows where a log begins, and leaves room below the window that replaces it', async () => {
  const { sessions, conversation } = setup()
  sessions.update([entryOf(['send', 'follow'])])
  const open = async (rows: Row[]) => {
    const frames = feed()
    conversation.follow.mockImplementationOnce((_ref: unknown, _from: unknown, signal: AbortSignal) => frames.read(signal))
    frames.push({ cursor: '1' as never, kind: 'baseline', page: { state: { turn: null }, rows, pending: [], hasEarlier: rows.length > 0 } })
    const leaving = new AbortController()
    const follow = sessions.session.follow({ address }, leaving.signal)[Symbol.asyncIterator]()
    const window = await windowOf(follow)
    leaving.abort()
    await follow.next()
    return window
  }
  expect(await open([])).toMatchObject({ cursor: -1, records: [] })
  const first = await open([said('ask', 10, 'now', 'user')])
  const again = await open([said('ask', 10, 'now', 'user')])
  expect(again.records[0]).toMatchObject({ event: { seq: first.cursor + 1 } })
  conversation.earlier.mockReturnValueOnce(succeeded({ rows: [said('older', 1, 'before', 'user')], hasEarlier: false }))
  const older = await sessions.session.page({ address })
  expect(older).toMatchObject({ ok: true, value: { hasMore: false } })
  if (older.ok) expect(older.value.records.at(-1)).toMatchObject({ event: { seq: first.cursor } })
})

it('sends under the request of the composer and says a refusal in the user\'s words', async () => {
  const { sessions, conversation, index } = setup()
  sessions.update([entryOf(['send'])])
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm1', status: 'accepted' }))
  const prompt = (requestId: string) => sessions.session.prompt({
    sessionId, requestId: brandString<SessionRequestId>(requestId), content: [{ type: 'text', text: 'hello' }], mode: 'queue',
  })
  expect(await prompt('r1')).toMatchObject({ ok: true })
  expect(conversation.send).toHaveBeenCalledWith(ref, { operationId: 'r1', prompt: [{ type: 'text', text: 'hello' }] }, undefined)
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  expect(await prompt('r2')).toMatchObject({ ok: false, error: { message: 'This CLI is not signed in. Sign in from a terminal' } })
  index.archive.mockReturnValueOnce(refused('oa/storage') as never)
  await expect(sessions.setArchived(sessionId, true)).rejects.toThrow('Check the disk space')
  await sessions.setArchived(sessionId, false)
  expect(index.unarchive).toHaveBeenCalledWith(ref)
})
