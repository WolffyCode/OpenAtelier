// @vitest-environment jsdom
/** The directory's Sessions as DSH reads them: catalog rows, what each of them takes, and the calls about one. */
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionFollowFrame, SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  AgentEntry, AgentInputs, ConversationItem, Cursor, ItemId, MessageId, Row, SessionEntry, SupplierId, Task, TaskId, TurnId,
} from '@openatelier/agent-contracts/public'
import { expect, it, vi } from 'vitest'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { AgentSessions } from '../src/client/source.ts'
import { createBackendError } from '@openatelier/backend-client/testing'
import { ConversationMarks } from '../src/client/directory/marks.ts'
import { busyEnterOf, entryOf, feed, hostId, ref, refused, scopeWith, sessionId, succeeded, translate } from './support/directory.client.ts'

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

const inputs: AgentInputs = { prompt: { image: true }, images: { mediaTypes: ['image/png'], maxCount: 1, maxBytes: 3 }, mcp: {}, plugins: [] }

function setup() {
  const list = { getSnapshot: () => ({ byId: { [sessionId]: { cwd: '/work' } } }) }
  const scope = scopeWith({ sessions: { list, binding: () => undefined }, conversation: { senders: { set: () => {} } } })
  const pending = vi.fn()
  const sessions = new AgentSessions(scope.ctx, hostId, pending, translate, () => ({ inputs, suppliers: [] as AgentEntry['suppliers'] }) as AgentEntry, busyEnterOf('steer'))
  return { ...scope, pending, sessions }
}

it('lists each Session with what it takes, and tells a row again only when something in it changed', () => {
  const { sessions } = setup()
  const idle = entryOf(['send', 'follow'])
  sessions.list.update([idle])
  const [first] = sessions.rows.getSnapshot()
  expect(first).toMatchObject({ sessionId, cwd: '/work', running: false, projections: { values: { title: 'Title' } } })
  expect([...sessions.grants.getSnapshot().get(sessionId) ?? []]).toEqual(['session/prompt', 'fileUploads/upload'])
  sessions.list.update([idle])
  expect(sessions.rows.getSnapshot()[0]).toBe(first)
  sessions.list.update([entryOf(['send', 'cancel', 'rename', 'archive'], { status: 'needs-input' })])
  const [second] = sessions.rows.getSnapshot()
  expect(second?.running).toBe(true)
  expect(second?.projections?.asOfSeq).toBeGreaterThan(first?.projections?.asOfSeq ?? Infinity)
  expect([...sessions.grants.getSnapshot().get(sessionId) ?? []]).toEqual(['session/prompt', 'fileUploads/upload', 'session/cancel', 'session/rename', 'workspace/archiveSession'])
  sessions.list.update([])
  expect(sessions.owns(sessionId)).toBe(false)
})

it('stops a turn and renames a conversation by the id Paseo has for it, and says what came of a lost answer', async () => {
  const { sessions, backend } = setup()
  sessions.list.update([entryOf(['cancel', 'rename'])])
  const { stop, rename } = {
    stop: () => sessions.session.cancel({ sessionId }), rename: () => sessions.session.rename({ sessionId, title: 'New' }),
  }
  backend.answer('chat.cancel', () => {})
  backend.answer('agents.update', () => {})
  expect(await stop()).toEqual({ ok: true, value: { accepted: true } })
  expect(await rename()).toMatchObject({ ok: true, value: { title: 'New' } })
  expect(backend.requests('chat.cancel').map(({ args }) => args)).toEqual([[ref.id]])
  expect(backend.requests('agents.update').map(({ args }) => args)).toEqual([[ref.id, { name: 'New' }]])

  backend.answer('agents.update', () => { throw createBackendError({ message: 'for the log', userMessage: 'The name is taken' }) })
  expect(await rename()).toMatchObject({ ok: false, error: { message: 'The name is taken' } })
  backend.answer('chat.cancel', () => new Promise<never>(() => {}))
  const underway = stop()
  backend.losePaseo()
  expect(await underway).toMatchObject({ ok: false, error: { message: translate('unconfirmed.stopTurn') } })
  expect(await stop()).toMatchObject({ ok: false, error: { message: translate('error.offline') } })
})

it('hides only the key in a refused stop or rename, preferring the message meant for the user', async () => {
  const { sessions, backend } = setup()
  sessions.list.update([entryOf(['cancel', 'rename'])])
  const fakeKey = ['sk', 'TEST-NOT-A-KEY-123456'].join('-')
  using warnings = vi.spyOn(console, 'warn')
  using errors = vi.spyOn(console, 'error')
  backend.answer('chat.cancel', () => {
    throw createBackendError({ message: `Stop refused: ${fakeKey}, try again.` })
  })
  backend.answer('agents.update', () => {
    throw createBackendError({ message: 'for the log', userMessage: `改名失败：${fakeKey}，请重试。` })
  })
  const stopped = await sessions.session.cancel({ sessionId })
  const renamed = await sessions.session.rename({ sessionId, title: 'New' })
  expect(warnings).not.toHaveBeenCalled()
  expect(errors).not.toHaveBeenCalled()
  expect(stopped).toMatchObject({ ok: false, error: { message: 'Stop refused: ••••, try again.' } })
  expect(renamed).toMatchObject({ ok: false, error: { message: '改名失败：••••，请重试。' } })
})

it('keeps a Session just made until the index lists it, and lets it go with the index afterwards', () => {
  const { sessions } = setup()
  const { agentId } = entryOf([])
  expect(sessions.list.adopt(ref, { agentId }, '/work')).toBe(sessionId)
  sessions.list.update([])
  expect(sessions.owns(sessionId)).toBe(true)
  sessions.list.update([entryOf(['send'])])
  sessions.list.update([])
  expect(sessions.owns(sessionId)).toBe(false)
})

it('follows a conversation with its to-dos and requests, and loads the turns before it', async () => {
  const { sessions, conversation, pending } = setup()
  sessions.list.update([entryOf(['send', 'follow'])])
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
  sessions.list.update([entryOf(['send', 'follow'])])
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
  const cleared = await open([])
  expect(cleared.cursor).toBe(again.cursor + 1)
  expect(cleared.records).toMatchObject([{ event: { type: 'oa/history-cleared', seq: cleared.cursor, ignorable: true } }])
})

it.each(['before receipt', 'after receipt', 'after history', 'queued', 'refused'])(
  'anchors a connection change to the last prompt in the conversation: %s', async (when) => {
    localStorage.clear()
    const { sessions, conversation, catalog } = setup()
    const entry = entryOf(['send', 'follow', 'configure'], { supplierId: brandString<SupplierId>('own') })
    sessions.list.update([entry])
    const select = (category: 'supplier' | 'model', currentValue: string) => ({
      type: 'select' as const, category, id: category, currentValue, description: '', name: category,
      options: [{ value: 'glm-5.4', name: 'GLM 5.4', description: '' }],
    })
    const fast = (currentValue: boolean) => ({ id: 'fast_mode', type: 'boolean' as const, name: 'Fast', description: '', currentValue })
    sessions.states.set(sessionId, { config: [select('supplier', 'own'), select('model', 'opus'), fast(true)] })
    const outside = when === 'queued' || when === 'refused'
    const previous = [said('earlier', 1, 'one', 'user'), said('reply', 2, 'one')]
    if (outside) sessions.history.take(sessionId, previous, true)
    const receipt = { messageId: 'first', status: 'accepted', isQueued: when === 'queued' }
    const first = Promise.withResolvers<unknown>()
    conversation.send.mockReturnValueOnce(first.promise)
    const sent = sessions.session.prompt({
      sessionId, requestId: brandString<SessionRequestId>('r1'), content: [{ type: 'text', text: 'first' }], mode: 'queue',
    })
    const inFlight = when === 'before receipt' || outside
    if (!inFlight) {
      first.resolve(await succeeded(receipt))
      await sent
    }
    const rows = outside ? previous : [said('first', 1, 'one', 'user'), said('answer', 2, 'one')]
    if (when === 'after history') sessions.history.take(sessionId, rows, true)
    const target = { agentId: entry.agentId, supplierId: brandString<SupplierId>('glm'), modelId: 'glm-5.4' }
    const switched = [select('supplier', 'glm'), select('model', 'glm-5.4')]
    catalog.options.mockReturnValueOnce(succeeded([fast(false)]))
    conversation.configure.mockReturnValueOnce(succeeded([...switched, fast(true)]))
      .mockReturnValueOnce(succeeded([...switched, fast(false)]))
    const switching = sessions.settings.configure(sessionId, target)
    if (inFlight) {
      expect(conversation.configure).not.toHaveBeenCalled()
      first.resolve(when === 'refused' ? refused('oa/login-required') : succeeded(receipt))
      expect((await sent).ok).toBe(when !== 'refused')
    }
    await switching
    expect(catalog.options).toHaveBeenCalledWith({ ...target, hostId, cwd: '/work' })
    expect(conversation.configure.mock.calls.map(call => call[1])).toEqual([
      { configId: 'supplier', value: 'glm' }, { configId: 'fast_mode', value: false },
    ])
    expect(sessions.states.current.getSnapshot().get(sessionId)?.config).toContainEqual(fast(false))
    const after = brandString<MessageId>(outside ? 'earlier' : 'first')
    expect(new ConversationMarks().after(sessionId, after)).toEqual([{ kind: 'model', after, model: 'GLM 5.4' }])
    if (outside) expect(new ConversationMarks().after(sessionId, brandString<MessageId>('first'))).toEqual([])
    for (const { sessions: view, conversation: remote } of [{ sessions, conversation }, setup()]) {
      view.list.update([entry])
      const frames = feed()
      remote.follow.mockImplementationOnce((_ref, _from, signal) => frames.read(signal))
      frames.push({ cursor: brandString<Cursor>('1'), kind: 'baseline', page: { state: { turn: null }, rows, pending: [], hasEarlier: false } })
      const leaving = new AbortController()
      const follow = view.session.follow({ address }, leaving.signal)[Symbol.asyncIterator]()
      const opened = await windowOf(follow)
      leaving.abort()
      await follow.return?.(undefined)
      expect(JSON.stringify(opened.records).match(/GLM 5\.4 from here on/gu)).toHaveLength(1)
    }
    localStorage.clear()
  },
)

it('sends under the request of the composer and says a refusal in the user\'s words', async () => {
  const { sessions, conversation, index } = setup()
  sessions.list.update([entryOf(['send'])])
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm1', status: 'accepted' }))
  const prompt = (requestId: string) => sessions.session.prompt({
    sessionId, requestId: brandString<SessionRequestId>(requestId), content: [{ type: 'text', text: 'hello' }], mode: 'queue',
  })
  expect(await prompt('r1')).toMatchObject({ ok: true })
  expect(conversation.send).toHaveBeenCalledWith(ref, { operationId: 'r1', whenBusy: 'steer', prompt: [{ type: 'text', text: 'hello' }] }, undefined)
  conversation.send.mockReturnValueOnce(refused('oa/login-required'))
  expect(await prompt('r2')).toMatchObject({ ok: false, error: { message: 'No key is stored for this model provider. Add it and send again, or choose another one' } })
  index.archive.mockReturnValueOnce(refused('oa/unknown-result') as never).mockReturnValueOnce(refused('oa/unknown-result') as never)
  await expect(sessions.list.setArchived(sessionId, true)).rejects.toThrow('whether it was archived')
  await expect(sessions.list.setArchived(sessionId, true, 'put-away')).rejects.toThrow('whether it was cleared')
  index.archive.mockReturnValueOnce(refused('oa/storage') as never)
  await expect(sessions.list.setArchived(sessionId, true)).rejects.toThrow('Check the disk space')
  await sessions.list.setArchived(sessionId, false)
  expect(index.unarchive).toHaveBeenCalledWith(ref)
})

it('sends images the agent takes, says why it does not take others, and reads one back by its address', async () => {
  const { sessions, conversation } = setup()
  sessions.list.update([entryOf(['send', 'queue'])])
  const requestId = brandString<SessionRequestId>('r1')
  const image = (data: string) => ({ type: 'image' as const, mediaType: 'image/png' as const, data })
  const send = (...images: ReturnType<typeof image>[]) => sessions.session.prompt({ sessionId, requestId, mode: 'queue', content: images })
  expect(await send(image('AQIDBA=='))).toMatchObject({ ok: false, error: { message: 'An image can be 0 MB at most' } })
  expect(await send(image('AQID'), image('AQID'))).toMatchObject({ ok: false, error: { message: 'A message can bring 1 images at most' } })
  expect(conversation.send).not.toHaveBeenCalled()
  conversation.send.mockReturnValueOnce(succeeded({ messageId: 'm1', status: 'accepted' }))
  expect(await send(image('AQID'))).toMatchObject({ ok: true })
  expect(conversation.send.mock.lastCall?.[1]).toMatchObject({ prompt: [{ type: 'image', data: 'AQID', mimeType: 'image/png' }] })
  conversation.image.mockReturnValueOnce(succeeded({ type: 'image', data: 'AQID', mimeType: 'image/webp' }))
  const attachment = { attachmentId: brandString<AttachmentId>('file:///up/a.png'), mediaType: 'image/png' as const, bytes: 0, width: 0, height: 0 }
  expect(await sessions.session.attachment({ sessionId, attachment })).toEqual({
    ok: true, value: { data: 'AQID', attachment: { ...attachment, mediaType: 'image/webp', bytes: 3 } },
  })
  expect(conversation.image).toHaveBeenCalledWith(ref, 'file:///up/a.png')
})

it('lists a subagent looked at under its conversation, reads it by its task and forgets it once put away', async () => {
  const { sessions, conversation } = setup()
  sessions.list.update([entryOf(['send', 'follow'])])
  const task: Task = {
    id: brandString<TaskId>('finder'), kind: 'subagent', title: 'Find it', detail: 'Explore · Haiku 5.5 · 66.5k tokens', status: 'running', actions: ['follow-task'],
  }
  const child = sessions.list.openTask(sessionId, task)
  expect(sessions.rows.getSnapshot().at(-1)).toMatchObject({ sessionId: child, origin: 'subagent', parentSessionId: sessionId })
  // Nobody writes to it or puts it away.
  expect([...sessions.grants.getSnapshot().get(child) ?? []]).toEqual([])
  const stream = feed()
  conversation.followTask.mockImplementation((_ref: unknown, _task: unknown, _from: unknown, signal: AbortSignal) => stream.read(signal))
  const leaving = new AbortController()
  const follow = sessions.session.follow({ address: { kind: 'session', sessionId: child } } as never, leaving.signal)[Symbol.asyncIterator]()
  stream.push({ cursor: brandString<Cursor>('1'), kind: 'baseline', page: {
    state: { turn: { id: brandString<TurnId>('finder') } }, rows: [said('found', 1, 'finder')], pending: [], hasEarlier: false,
  } })
  expect((await windowOf(follow)).records).not.toHaveLength(0)
  expect(conversation.followTask.mock.lastCall?.slice(0, 2)).toEqual([ref, 'finder'])
  expect(sessions.rows.getSnapshot().at(-1)?.running).toBe(true)
  // Its images are its conversation's.
  conversation.image.mockReturnValueOnce(succeeded({ type: 'image', data: 'AQID', mimeType: 'image/png' }))
  const attachment = { attachmentId: brandString<AttachmentId>('file:///a.png'), mediaType: 'image/png' as const, bytes: 0, width: 0, height: 0 }
  expect(await sessions.session.attachment({ sessionId: child, attachment })).toMatchObject({ ok: true })
  expect(conversation.image).toHaveBeenCalledWith(ref, 'file:///a.png')
  leaving.abort()
  // Another window lists it again, as the tab on it is still there.
  const again = setup().sessions
  again.list.update([entryOf(['send'])])
  expect(again.owns(child)).toBe(true)
  conversation.stopTask.mockReturnValueOnce(refused('oa/unknown-result'))
  await expect(sessions.tasks.stop(sessionId, task.id)).rejects.toThrow('whether it stopped')
  conversation.archiveTasks.mockReturnValueOnce(succeeded([]))
  await sessions.tasks.putAway(sessionId, [task.id])
  sessions.list.update([entryOf(['send'])])
  expect(sessions.owns(child)).toBe(false)
})

it('starts a new conversation on the connection the Host sets, and like the one before where it sets none', () => {
  const { agentId } = entryOf([])
  const [relayId, workId] = [brandString<SupplierId>('relay'), brandString<SupplierId>('work')]
  const model = { id: 'opus', label: 'Opus', description: '', strengths: [], defaultStrengthId: 'medium' }
  const agent = (defaults: AgentEntry['defaults'], availability: AgentEntry['availability']): AgentEntry => ({
    hostId, id: agentId, order: 0, label: 'One', availability, modes: [], capabilities: [], inputs, defaults,
    suppliers: availability !== 'ready' ? [] : [{ id: workId, label: 'Work', official: false, status: 'ready', models: [model], defaultModelId: 'opus' }],
  })
  const startingWith = (defaults: AgentEntry['defaults'] | undefined, availability: AgentEntry['availability'] = 'ready') => {
    const { ctx } = scopeWith({})
    const sessions = new AgentSessions(
      ctx, hostId, vi.fn(), translate, () => defaults && agent(defaults, availability), busyEnterOf('steer'),
    )
    sessions.list.update([entryOf(['send'], { supplierId: relayId, modelId: 'glm', modeId: 'plan' })])
    return [sessions.settings.startingSettingsOf(sessionId), sessions.settings.settingsOf(sessionId)]
  }
  const before = { agentId, supplierId: relayId, modelId: 'glm', modeId: 'plan' }
  expect(startingWith({ supplierId: workId, isSupplierSet: true })).toEqual([
    { agentId, supplierId: workId, modelId: 'opus', strengthId: 'medium', modeId: 'plan' }, before,
  ])
  expect(startingWith({ supplierId: workId, isSupplierSet: false })).toEqual([before, before])
  expect(startingWith({ supplierId: workId })).toEqual([before, before])
  // Before the catalog has arrived the one before is not copied: it may run on the wrong account.
  expect(startingWith({ supplierId: workId, isSupplierSet: true }, 'loading')[0]).toEqual({ agentId, supplierId: workId, modeId: 'plan' })
  expect(startingWith({}, 'loading')[0]).toEqual({ agentId, modeId: 'plan' })
  expect(startingWith(undefined)[0]).toEqual({ agentId, modeId: 'plan' })
})

it('lists an independent child before it opens, keeping its own composer and identity after detach', () => {
  const { sessions } = setup()
  const child = { hostId, id: brandString<OaSessionId>('child') }
  const id = toDshSessionId(child.id)
  sessions.list.update([entryOf(['send']), entryOf(['send', 'follow'], { ref: child, parent: ref })])
  expect(sessions.rows.getSnapshot().find(row => row.sessionId === id)).toMatchObject({ origin: 'subagent', parentSessionId: sessionId })
  expect(sessions.grants.getSnapshot().get(id)?.has('session/prompt')).toBe(true)
  expect(sessions.refOf(id)).toEqual(child)
  sessions.list.update([entryOf(['send']), entryOf(['send', 'follow'], { ref: child })])
  expect(sessions.rows.getSnapshot().find(row => row.sessionId === id)?.parentSessionId).toBeUndefined()
  expect(sessions.refOf(id)).toEqual(child)
})

it('has what is open go on by itself before what it is under is put away, and nothing on the way back', async () => {
  const { sessions, index } = setup()
  const refTo = (id: string) => ({ hostId, id: brandString<OaSessionId>(id) })
  const under = (id: string, parent: typeof ref, more: Partial<SessionEntry> = {}) => entryOf(['send'], { ref: refTo(id), parent, ...more })
  sessions.list.update([
    entryOf(['send']), under('open', ref), under('below-open', refTo('open')), under('shut', ref), under('open-below', refTo('shut')),
    under('gone', ref, { archived: true }),
  ])
  await sessions.list.setArchived(sessionId, true)
  // Nobody said what is open.
  expect(index.detach).not.toHaveBeenCalled()
  const open = new Set(['open', 'below-open', 'open-below', 'gone'])
  sessions.list.isOpen = id => open.has(id)
  await sessions.list.setArchived(sessionId, false)
  expect(index.detach).not.toHaveBeenCalled()
  await sessions.list.setArchived(sessionId, true)
  expect(index.detach.mock.calls).toEqual([[refTo('open')], [refTo('open-below')]])
  expect(index.archive.mock.lastCall).toEqual([ref])
  expect(index.archive.mock.invocationCallOrder.at(-1)).toBeGreaterThan(index.detach.mock.invocationCallOrder.at(-1)!)
  // One that could not be detached would go with it.
  index.detach.mockReturnValueOnce(refused('oa/offline') as never)
  await expect(sessions.list.setArchived(sessionId, true)).rejects.toThrow()
  expect(index.archive).toHaveBeenCalledTimes(2)
})
