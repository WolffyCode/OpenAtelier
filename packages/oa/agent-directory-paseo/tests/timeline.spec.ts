/** The conversation window: daemon folding rules, the public projection of rows, and one reader's live stream. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConversationFrame } from '@openatelier/agent-contracts/public'
import type { TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { paseoProvider } from '../src/sessions.ts'
import { ClaudeTimeline, conversationItem, TimelineRows } from '../src/timeline.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next } from './fake-paseo.ts'

type Item = TimelineEntry['item']

const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: paseoProvider, instance, id: brandString<NativeId>('agent-1') }
const reply = (text: string, messageId?: string): Item => ({ type: 'assistant_message', text, ...(messageId ? { messageId } : {}) })
const said = (text: string, messageId: string): Item => ({ type: 'user_message', text, messageId })
const thought = (text: string): Item => ({ type: 'reasoning', text })
type ToolCall = Extract<Item, { type: 'tool_call' }>
const tool = (status: 'running' | 'completed', detail: ToolCall['detail']): ToolCall => (
  { type: 'tool_call', callId: 'call-1', name: 'Bash', status, error: null, detail }
)
const entry = (seqStart: number, item: Item, turnId = 'turn-1', seqEnd = seqStart): TimelineEntry => ({ seqStart, seqEnd, turnId, item })

test('chunks of one reply, and of one thought, merge into the row they continue under its first anchor', () => {
  const rows = new TimelineRows('e', [entry(1, said('hi', 'm1')), entry(2, reply('Hel', 'a1'))], 2)
  assert.equal(rows.fold(3, reply('lo', 'a1'), 'turn-1').anchor, 2)
  assert.equal(rows.fold(4, reply('!'), 'turn-1').anchor, 2)
  assert.equal(rows.fold(5, reply('next', 'a2'), 'turn-1').anchor, 5)
  assert.equal(rows.fold(6, thought('a'), 'turn-1').anchor, 6)
  assert.equal(rows.fold(7, thought('b'), 'turn-1').anchor, 6)
  // Another turn, or a chunk that does not directly follow, starts a row.
  assert.equal(rows.fold(8, thought('c'), 'turn-2').anchor, 8)
  assert.deepEqual(rows.held().map(row => [row.anchor, 'text' in row.item ? row.item.text : '']), [
    [1, 'hi'], [2, 'Hello!'], [5, 'next'], [6, 'ab'], [8, 'c'],
  ])
})

test('a reply with its message id continues across user rows recorded in between, a reply without one does not', () => {
  const rows = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, said('steer', 'm2'))], 2)
  assert.equal(rows.fold(3, reply('b', 'a1'), 'turn-1').anchor, 1)
  rows.fold(4, said('again', 'm3'), 'turn-1')
  assert.equal(rows.fold(5, reply('c'), 'turn-1').anchor, 5)
  // A gap in what the user rows cover breaks the continuation.
  const gapped = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, said('steer', 'm2'))], 2)
  assert.equal(gapped.fold(4, reply('b', 'a1'), 'turn-1').anchor, 4)
  assert.equal(new TimelineRows('e', [], -1).fold(0, reply('x', 'a1'), undefined).anchor, 0)
})

test('later states of a tool call update its row in the same turn, keeping known detail over an unknown one', () => {
  const rows = new TimelineRows('e', [entry(1, tool('running', { type: 'shell', command: 'ls', cwd: '/w' }))], 1)
  const updated = rows.fold(2, { ...tool('completed', { type: 'unknown', input: null, output: null }), metadata: { exit: 0 } }, 'turn-1')
  assert.equal(updated.anchor, 1)
  assert.deepEqual(updated.item.type === 'tool_call' && [updated.item.status, updated.item.detail.type, updated.item.metadata], ['completed', 'shell', { exit: 0 }])
  assert.equal(rows.fold(3, tool('running', { type: 'shell', command: 'pwd', cwd: '/w' }), 'turn-2').anchor, 3)
})

test('a retirement takes out the rows anchored in its range, and a retired call starts afresh', () => {
  const rows = new TimelineRows('e', [entry(1, said('a', 'm1')), entry(2, tool('running', { type: 'plan', text: 'p' })), entry(4, said('b', 'm2'))], 4)
  assert.deepEqual(rows.retire(2, 5).map(row => row.anchor), [2, 4])
  assert.equal(rows.endSeq, 5)
  assert.equal(rows.fold(6, tool('completed', { type: 'plan', text: 'p' }), 'turn-1').anchor, 6)
})

test('rows project to the conversation: messages by id, tools with their approval material, plans and failed turns', () => {
  assert.deepEqual(conversationItem({ type: 'user_message', text: 'hi', messageId: 'server', clientMessageId: 'mine' }, 'e:1'), {
    kind: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' }, messageId: 'mine' },
  })
  assert.deepEqual(conversationItem(thought('hm'), 'e:2'), {
    kind: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' }, messageId: 'e:2' },
  })
  const shell = conversationItem({
    type: 'tool_call', callId: 'c', name: 'Bash', status: 'canceled', error: null, detail: { type: 'shell', command: 'ls', output: 'x'.repeat(5000) },
  }, 'e:3')
  assert.deepEqual(shell?.kind === 'update' && shell.update.sessionUpdate === 'tool_call' && {
    status: shell.update.status, outcome: shell.update.outcome, tail: shell.update.outputTail?.length, detail: shell.update.detail,
  }, { status: 'failed', outcome: 'cancelled', tail: 4000, detail: { kind: 'incomplete', reason: 'Paseo gives no working directory for this command' } })
  assert.deepEqual(conversationItem({ type: 'todo', items: [{ text: 'a', completed: true }, { text: 'b', completed: false, status: 'in_progress' }] }, 'e:4'), {
    kind: 'update', update: { sessionUpdate: 'plan', entries: [
      { content: 'a', priority: 'medium', status: 'completed' }, { content: 'b', priority: 'medium', status: 'in_progress' },
    ] },
  })
  assert.deepEqual(conversationItem({ type: 'error', message: 'model overloaded' }, 'e:5'), { kind: 'error', code: 'turn-failed', message: 'model overloaded' })
  assert.equal(conversationItem({ type: 'compaction', status: 'completed' }, 'e:6'), undefined)
})

function setup(windowRows = 50, backlogLimit = 100) {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot()]
  paseo.state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, said('hi', 'm1')), entry(2, reply('Hel', 'a1'))], endSeq: 2, hasOlder: true })
  const timeline = new ClaudeTimeline(doubles.runtime, instance, { windowRows, backlogLimit })
  return { ...paseo, ...doubles, timeline }
}

const timelineEvent = (seq: number, item: Item, epoch = 'e') => ({
  type: 'agent_stream' as const,
  payload: { agentId: 'agent-1', timestamp: '', seq, epoch, event: { type: 'timeline' as const, provider: 'claude' as const, item, turnId: 'turn-1' } },
})

test('a reader gets the window, then only the events after it, with each chunk as an upsert of its whole row', async () => {
  const { timeline, stream, calls, releasedTimeline } = setup()
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.equal(calls.fetchAgentTimeline.mock.calls[0]?.[1].limit, 50)
  assert.deepEqual(baseline.kind === 'baseline' && [baseline.cursor, baseline.page.rows.map(row => row.id), baseline.page.hasEarlier, baseline.page.pending], ['1:e:2', ['e:1', 'e:2'], true, []])
  stream(timelineEvent(2, reply('Hel', 'a1')))
  stream(timelineEvent(3, reply('lo', 'a1')))
  const upsert = await next(frames)
  assert.deepEqual(upsert.kind === 'upsert' && [upsert.cursor, upsert.row.id, upsert.row.turn, upsert.row.item], ['1:e:3', 'e:2', 'turn-1', {
    kind: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' }, messageId: 'a1' },
  }])
  // Rows that are not shown move the cursor but publish nothing.
  stream(timelineEvent(4, { type: 'compaction', status: 'loading' }))
  stream(timelineEvent(5, reply('!', 'a1')))
  assert.deepEqual(await next(frames).then(frame => frame.cursor), '1:e:5')
  reader.abort()
  assert.equal((await frames.next()).done, true)
  assert.equal(releasedTimeline.mock.calls.length, 1)
})

test('a missing event, another epoch, a replacement or a rewind out of order makes the reader start from a fresh window', async () => {
  for (const change of [
    timelineEvent(4, reply('x')),
    timelineEvent(3, reply('x'), 'other'),
    { type: 'agent.timeline.replacement' as const, payload: { agentId: 'agent-1', epoch: 'e2' } },
    { type: 'agent.timeline.rewind' as const, payload: { agentId: 'agent-1', epoch: 'e', seq: 9, retireFromSeq: 1 } },
    { type: 'agent_stream' as const, payload: { agentId: 'agent-1', timestamp: '', event: { type: 'timeline' as const, provider: 'claude' as const, item: reply('x') } } },
  ]) {
    const { timeline, stream, calls } = setup()
    const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
    await next(frames)
    stream({ type: 'agent_stream', payload: { agentId: 'agent-2', timestamp: '', seq: 3, epoch: 'e', event: { type: 'timeline', provider: 'claude', item: reply('other agent') } } })
    stream(change)
    assert.equal((await next(frames)).kind, 'baseline', JSON.stringify(change))
    assert.equal(calls.fetchAgentTimeline.mock.calls.length, 2)
    await frames.return?.(undefined)
  }
})

test('a rewind in order retires the rows anchored in its range', async () => {
  const { timeline, stream } = setup()
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  stream({ type: 'agent.timeline.rewind', payload: { agentId: 'agent-1', epoch: 'e', seq: 3, retireFromSeq: 2 } })
  assert.deepEqual(await next(frames), { cursor: '1:e:3', kind: 'retire', id: 'e:2' })
  stream(timelineEvent(4, reply('again', 'a2')))
  assert.deepEqual((await next(frames)).kind === 'upsert' && 'e:4', 'e:4')
  await frames.return?.(undefined)
})

test('open requests come with the window, follow requests and resolutions, and end with the turn', async () => {
  const { timeline, stream, state } = setup()
  const asked = { id: 'p1', provider: 'claude' as const, name: 'AskUserQuestion', kind: 'question' as const, input: { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] } }
  state.agents = [agentSnapshot({ pendingPermissions: [asked] })]
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.page.pending.map(request => request.requestId), ['p1'])
  const event = (body: object) => ({ type: 'agent_stream' as const, payload: { agentId: 'agent-1', timestamp: '', event: { provider: 'claude' as const, ...body } } }) as never
  stream(event({ type: 'permission_requested', request: { id: 'p2', provider: 'claude', name: 'Bash', kind: 'tool' } }))
  const requests = (frame: ConversationFrame) => (frame.kind === 'pending' ? frame.requests.map(request => request.requestId) : undefined)
  assert.deepEqual(requests(await next(frames)), ['p1', 'p2'])
  stream(event({ type: 'permission_resolved', requestId: 'unknown', resolution: { behavior: 'deny' } }))
  stream(event({ type: 'permission_resolved', requestId: 'p1', resolution: { behavior: 'deny' } }))
  assert.deepEqual(requests(await next(frames)), ['p2'])
  stream(event({ type: 'usage_updated', usage: {} }))
  stream(event({ type: 'turn_canceled', reason: 'stopped' }))
  assert.deepEqual(requests(await next(frames)), [])
  stream(event({ type: 'turn_completed' }))
  stream(timelineEvent(3, reply('lo', 'a1')))
  assert.equal((await next(frames)).kind, 'upsert')
  await frames.return?.(undefined)
})

test('a reader that falls too far behind gets a fresh window instead of every change', async () => {
  const { timeline, stream, calls } = setup(50, 2)
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  for (const seq of [3, 4, 5, 6]) stream(timelineEvent(seq, reply(String(seq))))
  assert.equal((await next(frames)).kind, 'baseline')
  assert.equal(calls.fetchAgentTimeline.mock.calls.length, 2)
  await frames.return?.(undefined)
})

test('a failed subscription reports offline, a vanished agent not-found, and another installation is refused', async () => {
  const failing = setup()
  const frames = failing.timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  failing.failTimeline(new Error('gone'))
  await assert.rejects(frames.next(), (error: unknown) => error instanceof ProviderFailure && error.code === 'offline')
  const vanished = setup()
  vanished.state.agents = []
  await assert.rejects(vanished.timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]().next(),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'not-found')
  const other = { ...native, instance: brandString<InstanceId>('installation-2') }
  await assert.rejects(vanished.timeline.follow(other, undefined, new AbortController().signal)[Symbol.asyncIterator]().next(),
    (error: unknown) => error instanceof ProviderFailure && error.code === 'not-found')
})

test('a lost connection ends the reader quietly until another lease starts it again from a window', async () => {
  const { timeline, leases, calls } = setup()
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  leases[0]!.lost.abort()
  const again = await next(frames)
  assert.deepEqual(again.kind === 'baseline' && again.cursor, '2:e:2')
  assert.equal(calls.observeTimeline.mock.calls.length, 2)
  await frames.return?.(undefined)
})

test('folding keeps what it cannot improve on: calls outside the retired range, unknown details, rows without a turn', () => {
  const rows = new TimelineRows('e', [entry(1, tool('running', { type: 'unknown', input: 1, output: null })), entry(3, said('b', 'm2'))], 3)
  assert.deepEqual(rows.retire(3, 4).map(row => row.anchor), [3])
  const unknown = rows.fold(5, tool('completed', { type: 'unknown', input: 2, output: null }), 'turn-1')
  assert.deepEqual(unknown.item.type === 'tool_call' && [unknown.anchor, unknown.item.detail, 'metadata' in unknown.item], [1, { type: 'unknown', input: 2, output: null }, false])
  const known = rows.fold(6, tool('completed', { type: 'shell', command: 'ls', cwd: '/w' }), 'turn-1')
  assert.deepEqual(known.item.type === 'tool_call' && known.item.detail.type, 'shell')
  // A reply with its id does not continue a different reply across user rows.
  const steered = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, said('steer', 'm2'))], 2)
  assert.equal(steered.fold(3, reply('b', 'a2'), 'turn-1').anchor, 3)
  assert.equal(new TimelineRows('e', [entry(1, said('s', 'm1'))], 1).fold(2, reply('b', 'a1'), 'turn-1').anchor, 2)
  const loose = new TimelineRows('e', [{ seqStart: 1, seqEnd: 1, item: said('x', 'm1') }], 1).held()[0]!
  assert.equal(loose.turnId, undefined)
})

test('rows project with their own id as turn when the daemon gives none, and tools show only what they carry', () => {
  const running = conversationItem({ type: 'tool_call', callId: 'c', name: 'Read', status: 'running', error: null, detail: { type: 'read', filePath: 'a' } }, 'e:1')
  assert.deepEqual(running?.kind === 'update' && running.update, {
    sessionUpdate: 'tool_call', toolCallId: 'c', title: 'Read', kind: 'read', status: 'in_progress', detail: { kind: 'other', description: 'Read a' },
  })
  const quiet = conversationItem({ type: 'tool_call', callId: 'c', name: 'Bash', status: 'completed', error: null, detail: { type: 'shell', command: 'ls', cwd: '/w' } }, 'e:2')
  assert.deepEqual(quiet?.kind === 'update' && 'outputTail' in quiet.update, false)
  assert.deepEqual(conversationItem({ type: 'todo', items: [{ text: 'c', completed: false }] }, 'e:3'), {
    kind: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'c', priority: 'medium', status: 'pending' }] },
  })
})

test('a reader without a turn id on the daemon rows gets each row as its own turn', async () => {
  const { timeline, state } = setup()
  state.pages.set('agent-1', { epoch: 'e', entries: [{ seqStart: 1, seqEnd: 1, item: said('hi', 'm1') }], endSeq: 1, hasOlder: false })
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.page.rows.map(row => row.turn), ['e:1'])
  await frames.return?.(undefined)
})

test('while the daemon is unavailable the reader waits, and a later lease starts it from a window', async () => {
  const { timeline, failures, health } = setup()
  failures.push(new Error('starting'))
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const first = frames.next()
  await new Promise(resolve => setImmediate(resolve))
  health.push({ state: 'online', generation: 1 })
  const baseline = await first
  assert.equal(!baseline.done && baseline.value.kind, 'baseline')
  await frames.return?.(undefined)
})

test('a reader that leaves while the window is read, or whose window read fails as it leaves, ends quietly', async () => {
  for (const outcome of ['answer', 'fail'] as const) {
    const { timeline, calls } = setup()
    const read = Promise.withResolvers<undefined>()
    const original = calls.fetchAgentTimeline.getMockImplementation()!
    calls.fetchAgentTimeline.mockImplementationOnce(async (...args) => {
      await read.promise
      if (outcome === 'fail') throw new Error('socket closed')
      return original(...args)
    })
    const reader = new AbortController()
    const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
    const first = frames.next()
    await new Promise(resolve => setImmediate(resolve))
    reader.abort()
    read.resolve(undefined)
    assert.equal((await first).done, true, outcome)
  }
})
