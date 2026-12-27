/** Rows of the public protocol told as the Session events the conversation interface is built from. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { AgentId, ConversationItem, HostId, ItemId, MessageId, Page, PublicUpdate, Row, TurnId } from '@openatelier/agent-contracts/public'
import { describe, expect, it } from 'vitest'
import { earlierTurns, isTaskSource, RowTranscript, seatBefore, type TranscriptChange, type TranscriptContext } from '../src/client/transcript/transcript.ts'

const request = brandString<SessionRequestId>('request')

const context: TranscriptContext = {
  model: { provider: 'supplier', model: 'model' }, now: () => 1000,
  words: { truncated: 'cut', denied: 'refused', stopped: 'stopped' },
  failures: {
    'login-required': 'Sign in', 'key-refused': 'Check the key', 'rate-limited': 'Wait', 'usage-limit': 'Used up', 'service-error': 'Service', timeout: 'Slow',
    disconnected: 'Lost', 'context-full': 'Full', 'not-installed': 'Gone', 'turn-failed': '',
  },
  unexplained: { afterWords: 'See above', alone: 'No reason came' },
  rejectedPlan: 'Rejected plan',
  retried: 'tried again',
  compaction: { running: 'compacting', done: 'compacted', stopped: 'left', failed: 'failed', sizes: (before, after) => `${String(before)}>${String(after)}` },
  requestOf: message => message === 'sent-here' ? request : undefined,
  changesAfter: () => [],
  moved: ({ to }) => ({ title: `now ${String(to?.agentId)}` }),
  moving: () => ({ title: 'on its way' }),
  iconOf: agent => `${agent}-icon`,
  childUpdate: (event, title, child) => ({ title: `${title} ${event}`, ...child === undefined ? {} : { opens: brandString<SessionId>(child.id) } }),
}
const transcript = (firstSeq = 0) => new RowTranscript(context, { seq: firstSeq, turn: 1 })

let order = 0
function row(id: string, item: ConversationItem, turn = 'turn'): Row {
  order += 1
  return { id: brandString<ItemId>(id), turn: brandString<TurnId>(turn), order, item }
}

const update = (id: string, value: PublicUpdate, turn?: string) => row(id, { kind: 'update', update: value }, turn)
const user = (text: string, id = 'user', turn?: string) =>
  update(id, { sessionUpdate: 'user_message_chunk', messageId: brandString<MessageId>(id), content: { type: 'text', text } }, turn)
const text = (value: string, id = 'text', turn?: string) =>
  update(id, { sessionUpdate: 'agent_message_chunk', messageId: brandString<MessageId>(id), content: { type: 'text', text: value } }, turn)
const thought = (value: string, id = 'thought') =>
  update(id, { sessionUpdate: 'agent_thought_chunk', messageId: brandString<MessageId>(id), content: { type: 'text', text: value } })
const command = (status: 'in_progress' | 'completed' | 'failed', id = 'call', exitCode = 0) => update(id, {
  sessionUpdate: 'tool_call', toolCallId: id, name: 'Bash', kind: 'execute', status, detail: { kind: 'exec', command: 'ls', cwd: '/work' },
  ...status === 'in_progress' ? {} : { output: { text: 'a', truncated: false, exitCode, links: [] } },
})
const page = (rows: Row[], turn: string | null = null): Page => ({
  state: { turn: turn === null ? null : { id: brandString<TurnId>(turn) } }, rows, pending: [], hasEarlier: false,
})

it('keeps journal placement separate from missing turn boundaries', () => {
  const rows = [{ ...user('go'), startedAt: 100 }, { ...text('done'), endedAt: 126 }]
  const next = { ...user('another', 'next', 'second'), startedAt: 600 }
  expect(transcript().open(page([...rows, next])).events.find(event => event.type === 'turn/end')?.time).toBe(126)
  for (const history of [rows, [...rows, row('end', { kind: 'turn-end', reason: 'end_turn' })]]) {
    const { events } = transcript().open(page(history))
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', time: 126 })
    expect(events.at(-1)?.data).toHaveProperty('timing', { startedAt: 100, endedAt: 126 })
  }
})

it.each(['end_turn', 'cancelled', 'failed'] as const)('uses the same reported boundaries live and reopened for %s', (reason) => {
  const item: ConversationItem = reason === 'failed' ? { kind: 'error', code: 'turn-failed', message: 'Error' } : { kind: 'turn-end', reason }
  const rows = [{ ...user('go'), startedAt: 10 }, { ...text('answer'), endedAt: 250 }]
  const end = { ...row('end', item), endedAt: 900 }
  const live = transcript()
  const turn = { id: end.turn, startedAt: 40 }
  const { events } = live.open({ rows, state: { turn } })
  expect(events[0]).toMatchObject({ type: 'turn/start', time: 40, data: { timing: { startedAt: 40 } } })
  const completed = { type: 'turn/end', time: 900, data: { timing: { startedAt: 40, endedAt: 900 } } }
  expect(live.upsert(end)?.at(-1)).toMatchObject({ event: completed })
  expect(live.state({ turn: null })).toEqual([])
  expect(transcript().open(page([...rows, { ...end, startedAt: 40 }])).events.at(-1)).toMatchObject(completed)
  expect(transcript().open(page([...rows, end])).events.at(-1)?.data).toHaveProperty('timing', { startedAt: 10, endedAt: 900 })
})

it('starts with the prompt clock, adopts the real start once and settles on the reported boundaries', () => {
  const live = transcript()
  live.open(page([]))
  const turn = { id: brandString<TurnId>('real'), startedAt: 7000 }
  const first = live.upsert({ ...user('start', 'one', 'provisional'), startedAt: 1000 })
  expect(first?.[0]).toMatchObject({ event: { type: 'turn/start', data: { timing: { startedAt: 1000 } } } })
  expect(live.state({ turn })).toMatchObject([{ event: { type: 'oa-agent/turn-clock', data: { turn: 1, startedAt: 7000 } } }])
  expect(live.state({ turn })).toEqual([])
  live.upsert(text('still running', 'answer', 'real'))
  const steering = live.upsert({ ...user('also', 'two', 'real'), startedAt: 10_000 })
  expect(told(steering)?.join(' ')).not.toMatch(/turn-clock|turn\/start/u)
  const end = live.upsert({ ...row('end', { kind: 'turn-end', reason: 'cancelled' }, 'real'), endedAt: 14_100 })
  expect(end?.at(-1)).toMatchObject({ event: { type: 'turn/end', data: { timing: { startedAt: 7000, endedAt: 14_100 } } } })
})

it('updates an already closed turn after a later turn starts, without changing the new clock', () => {
  const live = transcript()
  const previous = { id: brandString<TurnId>('first'), startedAt: 3000 }
  live.open({ rows: [user('go', 'u1', 'first'), text('first reply', 'a1', 'first')], state: { turn: previous } })
  live.state({ turn: null })
  live.upsert({ ...user('again', 'u2', 'second'), startedAt: 20_000 })
  const stop = { ...row('late', { kind: 'turn-end', reason: 'cancelled' }, 'first'), startedAt: 3000, endedAt: 10_500 }
  expect(live.upsert(stop)).toMatchObject([{ event: { type: 'oa-agent/turn-clock', data: {
    turn: 1, startedAt: 3000, endedAt: 10_500, stoppedByUser: true,
  } } }])
  const end = live.upsert({ ...row('done', { kind: 'turn-end', reason: 'end_turn' }, 'second'), endedAt: 24_000 })
  expect(end?.at(-1)).toMatchObject({ event: { type: 'turn/end', data: { turn: 2, timing: { startedAt: 20_000, endedAt: 24_000 } } } })
})

it('uses content timestamps for each missing boundary and never uses journal receipt time', () => {
  const history = transcript().open(page([{ ...user('start'), startedAt: 1000 },
    { ...row('end', { kind: 'turn-end', reason: 'end_turn' }), endedAt: 3000 }]))
  expect(history.events.at(-1)?.data).toHaveProperty('timing', { startedAt: 1000, endedAt: 3000 })
  const missing = transcript().open(page([user('go'), text('done')]))
  expect(missing.events.at(-1)?.data).toHaveProperty('timing', {})
  const brief = transcript().open(page([{ ...user('go'), startedAt: 2300 }, { ...text('done'), startedAt: 5900 }]))
  expect(brief.events.at(-1)?.data).toHaveProperty('timing', { startedAt: 2300, endedAt: 5900 })
})

it('begins a turn with what another agent wrote, and says in a line that one it follows is done', () => {
  const from = { hostId: brandString<HostId>('host'), id: brandString<OaSessionId>('child') }
  const words = (id: string, event: 'message' | 'finished' | 'errored', more: object = {}) => update(id, {
    sessionUpdate: 'agent_notice', event, title: 'Child', text: 'the words', messageId: brandString<MessageId>(id), ...more,
  }, id)
  const { events } = transcript().open(page([words('a', 'message', { from }), text('ok', 'ra', 'a'), words('b', 'finished', { from }), text('ok', 'rb', 'b'), words('c', 'errored')]))
  const [written] = events.filter(event => event.type === 'user/message')
  expect(written?.data).toMatchObject({ content: [{ type: 'text', text: 'the words' }], source: { isTask: true, sender: { title: 'Child', opens: 'child' } } })
  expect(events.filter(event => event.type === 'oa-agent/notice').map(({ data }) => data)).toEqual([
    { id: 'b', title: 'Child finished', opens: 'child', severity: 'info', description: '' },
    { id: 'c', title: 'Child errored', severity: 'error', description: '' },
  ])
  expect(events.filter(event => event.type === 'turn/start')).toHaveLength(3)
})

it('keeps same-named senders distinct on replay and never repeats a delivered message or notification', () => {
  const words = (id: string, event: 'message' | 'needs-user' | 'finished', sender?: string) => update(id, {
    sessionUpdate: 'agent_notice', event, messageId: brandString<MessageId>(id), title: 'Child', text: 'the same words',
    ...sender === undefined ? {} : { from: { hostId: brandString<HostId>('host'), id: brandString<OaSessionId>(sender) } },
  })
  const rows = [words('a', 'message', 'one'), words('b', 'message', 'two'), words('c', 'message'), words('d', 'needs-user'), words('e', 'finished')]
  for (const replacing of [false, true]) {
    const conversation = transcript()
    const { events } = conversation.open(page(rows), replacing)
    expect(events.filter(event => event.type === 'user/message').map(event => event.data)).toMatchObject([
      { id: 'a', source: { sender: { title: 'Child', opens: 'one' } } },
      { id: 'b', source: { sender: { title: 'Child', opens: 'two' } } },
      { id: 'c', source: { sender: { title: 'Child' } } },
    ])
    expect(events.filter(event => event.type === 'oa-agent/notice').map(event => event.data)).toMatchObject([
      { id: 'd', title: 'Child needs-user' }, { id: 'e', title: 'Child finished' },
    ])
    for (const item of rows) expect(conversation.upsert(item)).toEqual([])
    expect(conversation.upsert(words('a', 'message', 'two'))).toBeUndefined()
  }
})

it('only accepts task sources with a valid sender when present', () => {
  const task = { kind: 'user', isTask: true }
  expect(isTaskSource({ ...task, sender: { title: 'Child' } })).toBe(true)
  expect(isTaskSource({ isTask: true })).toBe(false)
  for (const sender of [null, {}, { title: [] }, { title: 'Child', opens: 42 }]) expect(isTaskSource({ ...task, sender })).toBe(false)
})

/** What each frame says, without the ids and times around it. */
function told(change: TranscriptChange): string[] | undefined {
  return change?.map((frame) => {
    if (frame.type === 'event') return `${String(frame.event.seq)} ${frame.event.type}`
    return frame.frame.type
  })
}

it('says once, between two turns, what changed after the first', () => {
  const changes: { title: string; divider: 'model' }[] = []
  const conversation = new RowTranscript({ ...context, changesAfter: message => message === 'one' ? changes : [] }, { seq: 0, turn: 1 })
  const notices = (change: TranscriptChange) => change?.flatMap(frame =>
    frame.type === 'event' && frame.event.type === 'oa-agent/notice' ? [frame.event.data] : [])
  conversation.open(page([user('go', 'one', 'a'), text('ok', 'answer', 'a')]))
  changes.push({ title: 'Large from here on', divider: 'model' })
  const said = [{ id: 'one/change-0', severity: 'info', title: 'Large from here on', description: '', divider: 'model' }]
  expect(notices(conversation.upsert(user('more', 'two', 'b')))).toEqual(said)
  expect(notices(conversation.upsert(user('and more', 'three', 'c')))).toEqual([])
  // Another connection answers from now on, which shows before anything is sent, and what was chosen last holds.
  const connections: typeof changes = [{ title: 'GLM from here on', divider: 'model' }]
  const other = new RowTranscript({ ...context, changesAfter: () => connections }, { seq: 0, turn: 1 })
  connections.length = 0
  other.open(page([user('go', 'one', 'a'), text('ok', 'answer', 'a')]))
  for (const title of ['GLM from here on', 'Opus from here on']) {
    connections.splice(0, 1, { title, divider: 'model' })
    expect(other.changed()?.map(frame => frame.type === 'event' ? frame.event.data : frame)).toMatchObject([{ id: 'one/change-0', title }])
    expect(other.changed()).toEqual([])
  }
  // Opened anew, it stands at the same place.
  const again = new RowTranscript({ ...context, changesAfter: message => message === 'one' ? changes : [] }, { seq: 0, turn: 1 })
  const { events } = again.open(page([user('go', 'one', 'a'), user('more', 'two', 'b')]))
  const at = events.findIndex(event => event.type === 'oa-agent/notice')
  expect(events.slice(at - 1, at + 2).map(event => event.type)).toEqual(['turn/end', 'oa-agent/notice', 'turn/start'])
})

it('tells what a turn used by the reply that closed it, also of the turns before the window', () => {
  const usage = { input: '12.4K', output: '8.3K', cacheHit: '93%' }
  const end = (turn: string) => row(`${turn}-end`, { kind: 'turn-end', reason: 'end_turn', usage }, turn)
  const conversation = transcript()
  conversation.open(page([user('go', 'one', 'a'), text('Looking', 'first', 'a'), command('completed'), text('Done', 'last', 'a'), end('a')]))
  expect([...conversation.usages]).toEqual([['last', usage]])
  // A turn without a reply has nowhere to say it.
  conversation.upsert(user('more', 'two', 'b'))
  conversation.upsert(end('b'))
  expect(conversation.usages.size).toBe(1)
  const { usages } = earlierTurns(context, [user('go', 'one', 'a'), text('Done', 'last', 'a'), end('a')], { seq: 100, turn: 9 }, true)
  expect([...usages]).toEqual([['last', usage]])
})

it('tells each change of the to-do list as a call that writes it', () => {
  const entries = [{ content: 'Read', priority: 'medium', status: 'completed' }, { content: 'Write', priority: 'medium', status: 'in_progress' }] as const
  const { events } = transcript().open(page([user('go'), update('plan', { sessionUpdate: 'plan', entries }), text('ok')]))
  const calls = events.flatMap(({ type, data }) => type === 'tool/call' ? [data] : [])
  expect(calls).toMatchObject([{
    name: 'todo_write', arguments: '{"todos":[{"content":"Read","status":"completed"},{"content":"Write","status":"in_progress"}]}',
  }])
  expect(events.filter(({ type }) => type === 'tool/result')).toHaveLength(1)
})

describe('a window', () => {
  it('closes a finished turn, gives every reply a step and keeps the tools of one run together', () => {
    const window = transcript().open(page([user('go'), thought('hm'), text('first'), command('completed'), command('completed', 'second'), text('last', 'end')]))
    expect(window.events.map(event => event.type)).toEqual([
      'turn/start', 'step/start', 'user/message', 'assistant/message', 'step/end',
      'step/start', 'assistant/message', 'step/end',
      'step/start', 'tool/call', 'tool/result', 'tool/call', 'tool/result', 'step/end',
      'step/start', 'assistant/message', 'step/end', 'turn/end',
    ])
    expect(window.events.map(event => event.seq)).toEqual(window.events.map((_event, index) => index))
    expect(window.cursor).toBe(window.events.length - 1)
    expect(window.assistantStream.activeAttempt).toBeUndefined()
  })

  it('hands over the reply still being written, and continues it', () => {
    const conversation = transcript(40)
    const window = conversation.open(page([user('go'), text('half')], 'turn'))
    expect(window.events.at(-1)).toMatchObject({ type: 'user/message', seq: 42 })
    expect(window.assistantStream.activeAttempt).toMatchObject({ nextIndex: 1, stream: [{ chunk: { type: 'block-end', block: { type: 'text', text: 'half' } } }] })
    expect(conversation.upsert(text('half more'))).toMatchObject([{ frame: { type: 'chunk', index: 1, chunk: { type: 'text-delta', text: ' more' } } }])
  })

  it('is empty for a conversation without rows', () => {
    expect(transcript().open(page([]))).toMatchObject({ events: [], cursor: -1 })
  })
})

it('says of what a subagent is asked that the conversation it works for did', () => {
  const sourceIn = (told: TranscriptContext) => {
    const { events } = new RowTranscript(told, { seq: 0, turn: 1 }).open(page([user('go')]))
    const asked = events.find(event => event.type === 'user/message')?.data
    return typeof asked === 'object' && asked !== null && 'source' in asked ? asked.source : undefined
  }
  expect(isTaskSource(sourceIn({ ...context, isTask: true }))).toBe(true)
  expect(isTaskSource(sourceIn(context))).toBe(false)
})

it('counts the work of a subagent from its start, also where the window begins later', () => {
  const late: Row = { ...text('still at it'), startedAt: 90_000 }
  const startIn = (told: TranscriptContext) => new RowTranscript(told, { seq: 0, turn: 1 }).open(page([late], 'turn')).events.map(({ type, time }) => [type, time])
  expect(startIn({ ...context, isTask: true, taskStartedAt: 5_000 })).toEqual([['turn/start', 5_000], ['step/start', 90_000]])
  expect(startIn(context)[0]).toEqual(['turn/start', 90_000])
})

it('puts earlier turns right before the window, numbered on from their own start', () => {
  const window = transcript(100).open(page([user('now'), text('later')]))
  const { events, start } = earlierTurns(
    context, [user('one', 'u1', 't1'), text('first', 'a1', 't1'), user('two', 'u2', 't2'), text('second', 'a2', 't2')], { seq: 100, turn: 1 }, false,
  )
  expect(start).toEqual({ seq: events[0]?.seq, turn: -1 })
  expect([...events, ...window.events].map(event => event.seq))
    .toEqual(Array.from({ length: events.length + window.events.length }, (_, index) => start.seq + index))
  const turns = [...events, ...window.events].filter(event => event.type === 'turn/start').map(event => event.data)
  expect(turns).toMatchObject([{ turn: -1 }, { turn: 0 }, { turn: 1 }])
  // A turn stopped by the user stays told as stopped.
  const stopped = earlierTurns(context, [user('go', 'u3', 't3'), row('end', { kind: 'turn-end', reason: 'cancelled' }, 't3')], start, false)
  expect(stopped.events.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
})

describe('a live change', () => {
  const live = () => {
    const conversation = transcript()
    conversation.open(page([]))
    return conversation
  }

  it('streams a reply, then tells it as a message when a tool starts', () => {
    const conversation = live()
    expect(told(conversation.upsert(user('go')))).toEqual(['0 turn/start', '1 step/start', '2 user/message'])
    expect(told(conversation.upsert(text('He')))).toEqual(['start', 'chunk'])
    expect(told(conversation.upsert(text('Hello')))).toEqual(['chunk'])
    expect(told(conversation.upsert(command('in_progress')))).toEqual(['3 assistant/message', 'end', '4 step/end', '5 step/start', '6 tool/call'])
    expect(told(conversation.upsert(command('completed')))).toEqual(['7 tool/call', '8 tool/result'])
    expect(told(conversation.upsert(row('end', { kind: 'turn-end', reason: 'end_turn' })))).toEqual(['9 step/end', '10 turn/end'])
  })

  it('leaves the step of a tool that still runs open while the reply goes on', () => {
    const conversation = live()
    conversation.upsert(user('go'))
    conversation.upsert(command('in_progress'))
    expect(told(conversation.upsert(text('meanwhile')))).toEqual(['4 step/start', 'start', 'chunk'])
    expect(told(conversation.upsert(command('completed')))).toEqual(['5 tool/call', '6 tool/result'])
  })

  it('names the request a message was sent with, so its echo goes', () => {
    const [, , message] = live().upsert(user('go', 'sent-here')) ?? []
    expect(message).toMatchObject({ event: { data: { id: 'sent-here', source: { kind: 'user', rpcId: request } } } })
  })

  it('joins the turn that answers a message which came under a turn of its own', () => {
    const conversation = live()
    conversation.upsert(user('go', 'user', 'message-turn'))
    expect(told(conversation.upsert(text('hi', 'text', 'reply-turn')))).toEqual(['start', 'chunk'])
  })

  it('says nothing for a row told before, and asks for a new window when a settled one changed', () => {
    const conversation = live()
    conversation.upsert(user('go'))
    conversation.upsert(text('first'))
    conversation.upsert(command('completed'))
    expect(conversation.upsert(text('first'))).toEqual([])
    expect(conversation.upsert(command('completed'))).toEqual([])
    expect(conversation.upsert(text('changed'))).toBeUndefined()
    expect(conversation.upsert(command('failed', 'call', 2))).toBeUndefined()
  })

  it('replaces the whole text when a reply is rewritten while it is written', () => {
    const conversation = live()
    conversation.upsert(user('go'))
    conversation.upsert(text('draft'))
    expect(conversation.upsert(text('other'))).toMatchObject([{ frame: { chunk: { type: 'block-end', block: { type: 'text', text: 'other' } } } }])
  })

  it('ends a turn when the state says it is over, and only then', () => {
    const conversation = live()
    const turn = { id: brandString<TurnId>('turn') }
    conversation.upsert(user('go'))
    expect(conversation.state({ turn: null })).toEqual([])
    expect(conversation.state({ turn })).toEqual([])
    conversation.upsert(text('done'))
    expect(conversation.state({ queue: [] })).toEqual([])
    expect(told(conversation.state({ turn: null }))).toEqual(['3 assistant/message', 'end', '4 step/end', '5 turn/end'])
    expect(conversation.state({ turn: null })).toEqual([])
  })

  it('tells a compaction in one row that changes as it goes', () => {
    const conversation = transcript()
    conversation.open(page([user('go'), text('done')]))
    const compaction = (more: object) =>
      update('compact', { sessionUpdate: 'compaction_update', compactionId: 'c', status: 'in_progress', ...more })
    expect(conversation.upsert(compaction({}))).toMatchObject([{ event: { type: 'oa-agent/notice', ignorable: true, data: { title: 'compacting' } } }])
    expect(conversation.upsert(compaction({ status: 'completed', tokensBefore: 9, tokensAfter: 2, summary: 'kept' }))).toMatchObject([
      { event: { type: 'oa-agent/notice-change', data: { id: 'compact', title: 'compacted', description: '9>2', detail: 'kept' } } },
    ])
    expect(conversation.upsert(compaction({ status: 'failed', error: 'no room' }))).toMatchObject([
      { event: { data: { severity: 'error', title: 'failed', description: 'no room' } } },
    ])
  })

  it('ends a failed turn with its message, and a stopped one as stopped by the user', () => {
    const failed = live()
    failed.upsert(user('go'))
    expect(failed.upsert(row('error', { kind: 'error', code: 'turn-failed', message: 'No quota' }))?.at(-1))
      .toMatchObject({ event: { type: 'turn/end', data: { reason: { kind: 'error', error: { reason: 'No quota', message: '' } } } } })
    // A subagent's failure comes without a reason: its last words tell it, when it had any.
    const endOf = (last: Row) => {
      const silent = live()
      silent.upsert(user('go'))
      silent.upsert(last)
      return silent.upsert(row('error', { kind: 'error', code: 'turn-failed', message: '' }))?.at(-1)
    }
    const saying = (message: string) => ({ event: { type: 'turn/end', data: { reason: { kind: 'error', error: { message } } } } })
    expect(endOf(text('API Error: 503'))).toMatchObject(saying('See above'))
    expect(endOf(command('completed'))).toMatchObject(saying('No reason came'))
    // One that comes when its turn is over is still said, in a turn of its own.
    const late = live()
    late.state({ turn: { id: brandString<TurnId>('turn') } })
    late.upsert(user('go'))
    late.state({ turn: null })
    expect(late.upsert(row('late', { kind: 'error', code: 'disconnected', message: 'gone' }))).toMatchObject([
      { event: { type: 'turn/start' } }, { event: { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'Lost' } } } } },
    ])
    // Words that name a command to type into the agent are left out where ours say what it is about.
    const refused = (code: 'not-installed' | 'login-required' | 'key-refused' | 'turn-failed', message: string) => {
      const conversation = live()
      conversation.upsert(user('go'))
      const frame = conversation.upsert(row('error', { kind: 'error', code, message }))?.at(-1)
      if (frame?.type !== 'event') throw new Error('The turn did not end')
      return (frame.event.data as { reason: { error: object } }).reason.error
    }
    const saidToLogIn = 'Not logged in · Please run /login'
    expect(refused('login-required', saidToLogIn)).toEqual({ message: 'Sign in', code: 'login-required' })
    expect(refused('key-refused', saidToLogIn)).toEqual({ message: 'Check the key', code: 'key-refused' })
    expect(refused('not-installed', 'Claude binary not found. Install Claude Code')).toEqual({ message: 'Gone', code: '' })
    expect(refused('login-required', '401')).toEqual({ reason: '401', message: 'Sign in', code: 'login-required' })
    expect(refused('turn-failed', saidToLogIn)).toMatchObject({ reason: saidToLogIn })
    // The reason stands first; what follows it is kept once, below.
    expect(refused('turn-failed', 'API Error: 403 Account temporarily unavailable\n\ncode: authentication_failed')).toEqual({
      reason: 'API Error: 403 Account temporarily unavailable', message: '', code: 'turn-failed', original: 'code: authentication_failed',
    })
    const stopped = live()
    stopped.upsert(user('go'))
    expect(stopped.upsert(row('end', { kind: 'turn-end', reason: 'cancelled' }))?.at(-1))
      .toMatchObject({ event: { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } } })
  })
})

it('announces what a turn changed in files when it ends, without the changes that failed', () => {
  const heard: unknown[] = []
  const listening = { ...context, changed: (...told: unknown[]) => { heard.push(told) } }
  const edit = (id: string, status: 'in_progress' | 'completed' | 'failed', turn = 'a') => update(id, {
    sessionUpdate: 'tool_call', toolCallId: id, name: 'Edit', kind: 'edit', status, detail: { kind: 'files', changes: [{ path: id, before: 'a', after: 'b' }] },
  }, turn)
  const conversation = new RowTranscript(listening, { seq: 0, turn: 1 })
  conversation.open(page([user('go', 'one', 'a')], 'a'))
  for (const change of [edit('x', 'in_progress'), edit('x', 'completed'), edit('y', 'failed'), edit('z', 'completed')]) conversation.upsert(change)
  expect(heard).toEqual([])
  const end = conversation.state({ turn: null })
  expect(end?.map(frame => frame.type === 'event' && [frame.event.type, frame.event.data])).toContainEqual(['workspace/changes', { turn: 1 }])
  const [announced] = end?.filter(frame => frame.type === 'event' && frame.event.type === 'workspace/changes') ?? []
  const change = (path: string) => ({ path, before: 'a', after: 'b' })
  expect(heard).toEqual([[announced?.type === 'event' && announced.event.seq, 1, [change('x'), change('z')]]])
  // Turns loaded later announce theirs once, under the numbers they get.
  heard.length = 0
  const { events } = earlierTurns(listening, [user('before', 'two', 'b'), edit('w', 'completed', 'b')], { seq: 100, turn: 5 }, true)
  const seq = events.find(event => event.type === 'workspace/changes')?.seq
  expect(heard).toEqual([[seq, 4, [change('w')]]])
})

it('tells a command and its answer once each, and a remark of the agent where it was made', () => {
  const conversation = transcript()
  conversation.open(page([user('go')], 'turn'))
  const run = (status: 'in_progress' | 'completed', output?: string) => update('command', {
    sessionUpdate: 'command_run', name: 'context', input: '', status, ...output === undefined ? {} : { output },
  })
  // The line itself opened a turn, which the answer does not belong to.
  const started = conversation.upsert(run('in_progress'))
  expect(told(started)).toEqual(['3 step/end', '4 turn/end', '5 command/run'])
  expect(started?.at(-1)).toMatchObject({ event: { data: { commandId: 'command', name: 'context' } } })
  expect(conversation.upsert(run('completed', '12%'))).toMatchObject([{ event: { type: 'command/done', data: { kind: 'success', text: '12%' } } }])
  expect(conversation.upsert(run('completed', '12%'))).toEqual([])
  const notice = update('notice', { sessionUpdate: 'notice', severity: 'error', title: 'No quota' })
  expect(conversation.upsert(notice)).toMatchObject([{ event: { type: 'oa-agent/notice', data: { severity: 'error', title: 'No quota' } } }])
  expect(conversation.upsert(notice)).toEqual([])
})

it('keeps a remark below what was said before it, also when that was not finished yet', () => {
  const remark = () => update('remark', { sessionUpdate: 'notice', severity: 'warning', title: 'Nearly used up' })
  /** What stands in the conversation once every reply is finished, from top to bottom. */
  const places = (told: readonly { type: string; data: unknown }[]) => told.flatMap(({ type, data }) => {
    if (type === 'assistant/message') return ['reply']
    return type === 'oa-agent/notice-change' && (data as { isPlacedHere?: true }).isPlacedHere === true ? ['remark'] : []
  })
  const { events } = transcript().open(page([user('go'), text('before'), remark(), text('after', 'after')]))
  expect(places(events)).toEqual(['reply', 'remark', 'reply'])
  // The reply goes on after it, and takes it along only once finished.
  const running = transcript()
  running.open(page([user('go'), text('bef'), remark()], 'turn'))
  expect(running.upsert(text('before'))).toMatchObject([{ type: 'assistant-stream' }])
  const next = (running.upsert(text('after', 'after')) ?? []).flatMap(frame => frame.type === 'event' ? [frame.event] : [])
  expect(places(next)).toEqual(['reply', 'remark'])
})

it('shows what came with a message: images as images, files as the composer names them, an excerpt below its source', () => {
  const link = (uri: string, name: string, mimeType?: string) => ({ type: 'resource_link' as const, uri, name, ...mimeType === undefined ? {} : { mimeType } })
  const sent = update('sent', {
    sessionUpdate: 'user_message_chunk', messageId: brandString<MessageId>('sent'), content: { type: 'text', text: '' },
    attachments: [
      link('file:///up/a%20b.png', 'a b.png', 'image/png'), link('file:///work/my%20notes.md', 'my notes.md'), link('file:///C:/work/a.ts', 'a.ts'),
      { type: 'resource', resource: { uri: 'file:///work/a.ts#L1-L2', text: 'one\ntwo' } },
    ],
  })
  const { events } = transcript().open(page([sent]))
  expect(events.find(event => event.type === 'user/message')?.data).toMatchObject({ content: [
    { type: 'image', attachment: { attachmentId: 'file:///up/a%20b.png', name: 'a b.png', mediaType: 'image/png' } },
    { type: 'text', text: '@"/work/my notes.md"\n\n@C:/work/a.ts\n\n> /work/a.ts\n> one\n> two' },
  ] })
})

describe('a conversation that goes to somebody else', () => {
  const [claude, codex] = ['claude', 'codex'].map(id => ({ agentId: brandString<AgentId>(id) })) as [{ agentId: AgentId }, { agentId: AgentId }]
  const change = (id: string, from: typeof claude, to: typeof claude) =>
    row(id, { kind: 'update', update: { sessionUpdate: 'agent_change', from, to, itemCount: 2, isShortened: false } }, 'second')
  const end = (modelId: string, turn: string) => row(`end-${turn}`, { kind: 'turn-end', reason: 'end_turn', modelId }, turn)
  const rows = () => [
    user('one', 'u1', 'first'), text('done', 't1', 'first'), end('opus', 'first'),
    change('move', claude, codex), user('two', 'u2', 'second'), text('done too', 't2', 'second'), end('sol', 'second'),
  ]

  it('says so between the turns, and knows who answered each', () => {
    const moved = rows()
    const told = new RowTranscript({ ...context, seat: seatBefore(moved, codex) }, { seq: 0, turn: 1 })
    const types = told.open(page(moved)).events.map(({ type }) => type)
    const at = types.indexOf('oa-agent/notice')
    expect(types.indexOf('turn/end')).toBeLessThan(at)
    expect(types.lastIndexOf('turn/start')).toBeGreaterThan(at)
    expect([...told.authors.values()]).toEqual([{ ...claude, modelId: 'opus' }, { ...codex, modelId: 'sol' }])
  })

  it('knows the same of the turns before a window', () => {
    const { authors } = earlierTurns({ ...context, seat: claude }, rows(), { seq: 50, turn: 9 }, true)
    expect([...authors]).toEqual([[7, { ...claude, modelId: 'opus' }], [8, { ...codex, modelId: 'sol' }]])
  })

  it('keeps the mark of the one it was with on a line about its model', () => {
    const told = new RowTranscript({
      ...context, seat: claude, changesAfter: message => message === 'u1' ? [{ title: 'GLM from here on', divider: 'model' }] : [],
    }, { seq: 0, turn: 1 })
    const notices = told.open(page(rows())).events.filter(({ type }) => type === 'oa-agent/notice').map(({ data }) => data)
    expect(notices).toMatchObject([{ divider: 'model', icon: 'claude-icon' }, { divider: 'move' }])
  })

  it('takes the line back that it is on its way once it stayed', () => {
    const told = transcript()
    told.open(page([user('one')]))
    const said = [told.moving(true), told.moving(false)].map(frames => frames?.flatMap(frame => frame.type === 'event' ? [frame.event.data] : []))
    expect(said).toMatchObject([[{ id: 'moving/1', isOngoing: true }], [{ id: 'moving/1', isGone: true }]])
  })
})
