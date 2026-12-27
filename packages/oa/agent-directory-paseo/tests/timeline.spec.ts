/** The conversation window: daemon folding rules, the public projection of rows, and one reader's live stream. */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { ConversationFrame, ItemId, SupplierId } from '@openatelier/agent-contracts/public'
import type { PaseoAgent } from '../src/agent.ts'
import { CallNotes } from '../src/call-notes.ts'
import { usable } from '../src/catalog.ts'
import { PaseoCommands } from '../src/commands.ts'
import { PaseoOptions } from '../src/options.ts'
import type { TimelineEntry } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { stoppedTurn } from '../src/sessions.ts'
import { conversationItem as itemOf, publicRows, TimelineRows } from '../src/rows.ts'
import { PaseoTasks } from '../src/tasks.ts'
import { PaseoQueue } from '../src/queue.ts'
import { PaseoTimeline } from '../src/timeline.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, next, noLaunches, scripted, scriptedKey } from './fake-paseo.ts'

type Item = TimelineEntry['item']
const conversationItem = (item: Item, id: string) => itemOf(item, id, { ...scripted, isOwnAccount: true, notes: new Map() })

const recorded = '2026-12-15T00:00:00.000Z'
const recordedAt = Date.parse(recorded)

const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const reply = (text: string, messageId?: string): Item => ({ type: 'assistant_message', text, ...(messageId ? { messageId } : {}) })
const said = (text: string, messageId: string): Item => ({ type: 'user_message', text, messageId })
const thought = (text: string): Item => ({ type: 'reasoning', text })
type ToolCall = Extract<Item, { type: 'tool_call' }>
const tool = (status: 'running' | 'completed', detail: ToolCall['detail']): ToolCall => (
  { type: 'tool_call', callId: 'call-1', name: 'Bash', status, error: null, detail }
)
const notice: Item = { type: 'notification', level: 'info', message: 'n' }
/** A row the conversation does not show. */
const hidden: Item = { type: 'plugin', id: 'x', pluginId: 'p', kind: 'k', version: 1, data: null }
const entry = (seqStart: number, item: Item, turnId = 'turn-1', seqEnd = seqStart): TimelineEntry => ({ timestamp: recorded, seqStart, seqEnd, turnId, item })

test('chunks of one reply, and of one thought, merge into the row they continue under its first anchor', () => {
  const rows = new TimelineRows('e', [entry(1, said('hi', 'm1')), entry(2, reply('Hel', 'a1'))], 2)
  assert.equal(rows.fold(3, reply('lo', 'a1'), 'turn-1', recordedAt).anchor, 2)
  assert.equal(rows.fold(4, reply('!'), 'turn-1', recordedAt).anchor, 2)
  assert.equal(rows.fold(5, reply('next', 'a2'), 'turn-1', recordedAt).anchor, 5)
  assert.equal(rows.fold(6, thought('a'), 'turn-1', recordedAt).anchor, 6)
  assert.equal(rows.fold(7, thought('b'), 'turn-1', recordedAt).anchor, 6)
  // Another turn, or a chunk that does not directly follow, starts a row.
  assert.equal(rows.fold(8, thought('c'), 'turn-2', recordedAt).anchor, 8)
  assert.deepEqual(rows.held().map(row => [row.anchor, 'text' in row.item ? row.item.text : '']), [
    [1, 'hi'], [2, 'Hello!'], [5, 'next'], [6, 'ab'], [8, 'c'],
  ])
})

test('a reply with its message id continues across notices recorded in between, but never across a user message', () => {
  const rows = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, notice)], 2)
  assert.equal(rows.fold(3, reply('b', 'a1'), 'turn-1', recordedAt).anchor, 1)
  rows.fold(4, hidden, 'turn-1', recordedAt)
  assert.equal(rows.fold(5, reply('c'), 'turn-1', recordedAt).anchor, 5)
  // A user message sent into the turn ends the reply before it.
  const steered = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, said('steer', 'm2'))], 2)
  assert.equal(steered.fold(3, reply('b', 'a1'), 'turn-1', recordedAt).anchor, 3)
  // Without an id on the earlier row, nothing shows they are one reply.
  const anonymous = new TimelineRows('e', [entry(1, reply('a')), entry(2, notice)], 2)
  assert.equal(anonymous.fold(3, reply('b', 'a1'), 'turn-1', recordedAt).anchor, 3)
  // A gap in what the notices cover breaks the continuation.
  const gapped = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, notice)], 2)
  assert.equal(gapped.fold(4, reply('b', 'a1'), 'turn-1', recordedAt).anchor, 4)
  assert.equal(new TimelineRows('e', [], -1).fold(0, reply('x', 'a1'), undefined, recordedAt).anchor, 0)
})

test('later states of a tool call update its row in the same turn, keeping known detail over an unknown one', () => {
  const rows = new TimelineRows('e', [entry(1, tool('running', { type: 'shell', command: 'ls', cwd: '/w' }))], 1)
  const updated = rows.fold(2, { ...tool('completed', { type: 'unknown', input: null, output: null }), metadata: { exit: 0 } }, 'turn-1', recordedAt)
  assert.equal(updated.anchor, 1)
  assert.deepEqual(updated.item.type === 'tool_call' && [updated.item.status, updated.item.detail.type, updated.item.metadata], ['completed', 'shell', { exit: 0 }])
  assert.equal(rows.fold(3, tool('running', { type: 'shell', command: 'pwd', cwd: '/w' }), 'turn-2', recordedAt).anchor, 3)
})

test('a retirement takes out the rows anchored in its range, and a retired call starts afresh', () => {
  const rows = new TimelineRows('e', [entry(1, said('a', 'm1')), entry(2, tool('running', { type: 'plan', text: 'p' })), entry(4, said('b', 'm2'))], 4)
  assert.deepEqual(rows.retire(2, 5).map(row => row.anchor), [2, 4])
  assert.equal(rows.endSeq, 5)
  assert.equal(rows.fold(6, tool('completed', { type: 'plan', text: 'p' }), 'turn-1', recordedAt).anchor, 6)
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
    status: shell.update.status, outcome: shell.update.outcome,
    length: shell.update.output?.text.length, truncated: shell.update.output?.truncated, detail: shell.update.detail,
  }, { status: 'failed', outcome: 'cancelled', length: 5000, truncated: false, detail: { kind: 'exec', command: 'ls' } })
  assert.deepEqual(conversationItem({ type: 'todo', items: [{ text: 'a', completed: true }, { text: 'b', completed: false, status: 'in_progress' }] }, 'e:4'), {
    kind: 'update', update: { sessionUpdate: 'plan', entries: [
      { content: 'a', priority: 'medium', status: 'completed' }, { content: 'b', priority: 'medium', status: 'in_progress' },
    ] },
  })
  assert.deepEqual(conversationItem({ type: 'error', message: 'model overloaded' }, 'e:5'), { kind: 'error', code: 'turn-failed', message: 'model overloaded' })
  assert.deepEqual(conversationItem({ type: 'compaction', status: 'completed', trigger: 'auto', preTokens: 900 }, 'e:6'), {
    kind: 'update', update: { sessionUpdate: 'compaction_update', compactionId: 'e:6', status: 'completed', trigger: 'auto', tokensBefore: 900 },
  })
  assert.deepEqual(conversationItem({ type: 'compaction', status: 'loading' }, 'e:6'), {
    kind: 'update', update: { sessionUpdate: 'compaction_update', compactionId: 'e:6', status: 'in_progress' },
  })
  assert.deepEqual(conversationItem({ type: 'notification', level: 'warning', message: 'slow' }, 'e:7'), {
    kind: 'update', update: { sessionUpdate: 'notice', severity: 'warning', title: 'slow' },
  })
  assert.equal(conversationItem(hidden, 'e:8'), undefined)
  // The daemon tells a new connection to the model as a call of a tool that never ran.
  const retry: Item = {
    type: 'tool_call', callId: 'codex-retry:1', name: 'codex_retry', status: 'failed', error: 'gone',
    detail: { type: 'plain_text', label: 'Reconnecting... 1/1', text: 'connection reset, api_key=abc123def' }, metadata: { synthetic: true, source: 'codex_stream_retry' },
  }
  const agentTold = (name: string, text: string, more: object = {}) => {
    const shown = conversationItem({
      type: 'tool_call', callId: 'paseo-agent-message:m1', name, status: 'completed', error: null, detail: { type: 'plain_text', label: 'Child', text }, ...more,
    }, 'e:10')
    assert.ok(shown?.kind === 'update')
    return shown.update
  }
  const finished = 'Agent agent-7 (Child) finished.\n\n<agent-response>\napi_key=abc123def\n</agent-response>'
  assert.deepEqual(agentTold('agent_finished', finished), {
    sessionUpdate: 'agent_notice', event: 'finished', sender: 'agent-7', title: 'Child', messageId: 'm1', text: finished.replace('abc123def', '••••'),
  })
  const agentMessage = { event: 'message', sender: { id: 'agent-1', title: 'Main' }, text: 'Look at it' }
  assert.deepEqual(agentTold('agent_message', 'Look at it', { detail: { type: 'plain_text', text: 'Look at it' }, agentMessage }), {
    sessionUpdate: 'agent_notice', event: 'message', sender: 'agent-1', title: 'Main', messageId: 'm1', text: 'Look at it',
  })
  assert.deepEqual(['agent_errored', 'agent_needs_permission', 'agent_closed'].map((name) => {
    const update = agentTold(name, 'Host gone')
    return update.sessionUpdate === 'agent_notice' && [update.event, update.sender]
  }), [['errored', undefined], ['needs-user', undefined], ['closed', undefined]])
  const stopped = agentTold('agent_errored', 'Agent agent-7 (Child) was canceled.\n\nError: gone')
  assert.deepEqual(stopped.sessionUpdate === 'agent_notice' && [stopped.event, stopped.sender], ['stopped', 'agent-7'])
  // A tool of the same name is a tool.
  assert.equal(agentTold('agent_finished', '', { callId: 'call-1' }).sessionUpdate, 'tool_call')
  const opening = (name: string, output: unknown, status = 'completed') => {
    const update = agentTold(name, '', { callId: 'call-1', status, detail: { type: 'unknown', input: {}, output } })
    return 'openedAgent' in update ? update.openedAgent : undefined
  }
  const answer = { output: JSON.stringify({ agentId: 'agent-7', modes: 'x'.repeat(5000) }) }
  assert.deepEqual([
    opening('mcp__paseo__create_agent', answer), opening('paseo.create_agent', { content: [{ type: 'text', text: JSON.stringify(answer) }] }),
    opening('mcp__other__create_agent', answer), opening('mcp__paseo__create_agent', answer, 'failed'), opening('mcp__paseo__create_agent', {}),
  ], ['agent-7', 'agent-7', undefined, undefined, undefined])
  const calling = (server: string, name: string) => {
    const update = agentTold(name, '', { callId: 'call-1', mcp: { server, tool: 'find' }, detail: { type: 'unknown', input: {}, output: null } })
    return 'detail' in update ? update.detail : undefined
  }
  const own = { kind: 'call', server: 'OpenAtelier', isOwn: true, tool: 'find', input: '{}' }
  assert.deepEqual([calling('paseo', 'mcp__paseo__find'), calling('paseo', 'paseo.find')], [own, own])
  assert.deepEqual(calling('docs', 'mcp__docs__find'), { kind: 'call', server: 'docs', tool: 'find', input: '{}' })
  assert.deepEqual(conversationItem(retry, 'e:9'), { kind: 'update', update: { sessionUpdate: 'model_retry', reason: 'connection reset, api_key=••••' } })
})

/** The conversation as shown: the turn and what each row says. */
const told = (rows: TimelineRows) => publicRows(scripted, rows).map(({ turn, item }) => {
  if (item.kind === 'update') return [turn, 'content' in item.update && item.update.content?.type === 'text' ? item.update.content.text : item.update.sessionUpdate]
  return [turn, item.kind === 'error' ? item.code : item.kind]
})
const failure = '[System Error] exceeded retry limit, last status: 429 Too Many Requests\n\ncode: tooMany'
const turnless = (seq: number, item: Item): TimelineEntry => ({ ...entry(seq, item), turnId: undefined })

test('why a turn failed is an error of that turn, however far its reply had come, and never the agent\'s reply', () => {
  const read = new TimelineRows('e', [entry(1, reply('Hel', 'a1')), turnless(2, reply(failure))], 2)
  const live = new TimelineRows('e', [entry(1, reply('Hel', 'a1'))], 1, 'turn-1')
  live.fold(2, reply(failure), undefined, recordedAt)
  for (const rows of [read, live]) assert.deepEqual(told(rows), [['turn-1', 'Hel'], ['turn-1', 'turn-failed']])
  const [, shown] = publicRows(scripted, read)
  assert.deepEqual(shown?.item, { kind: 'error', code: 'turn-failed', message: failure.slice('[System Error] '.length) })
  // The agent may write the same words itself: its reply has a message id, and a subagent's rows all have a turn.
  assert.deepEqual(told(new TimelineRows('e', [turnless(1, reply(failure, 'a1'))], 1)), [['e:1', failure]])
  assert.deepEqual(told(new TimelineRows('e', [entry(1, reply(failure))], 1)), [['turn-1', failure]])
})

test('an agent that stops after its turn completed fails no turn that went well', () => {
  const done = [entry(1, said('hi', 'm1')), entry(2, reply('Hello', 'a1'))]
  const live = new TimelineRows('e', done, 2, 'turn-1')
  live.complete('turn-1')
  live.fold(3, reply(failure), undefined, recordedAt)
  const model = { ...done[1]!, turnMetrics: [{ label: 'Model', value: 'opus' }] }
  const read = new TimelineRows('e', [done[0]!, model, turnless(3, reply(failure))], 3)
  const failed = ['e:3', 'turn-failed']
  assert.deepEqual(told(live), [['turn-1', 'hi'], ['turn-1', 'Hello'], failed])
  // Read later, the end of the one before also tells its model.
  assert.deepEqual(told(read), [['turn-1', 'hi'], ['turn-1', 'Hello'], ['turn-1', 'turn-end'], failed])
  // So does one after a turn the user stopped, which stays stopped.
  const stopped = new TimelineRows('e', [...done, turnless(3, reply(failure))], 3, undefined, ['turn-1'])
  assert.deepEqual(told(stopped), [['turn-1', 'hi'], ['turn-1', 'Hello'], ['turn-1', 'turn-end'], ['e:3', 'turn-failed']])
  // One more failure after a failed turn is another one.
  live.fold(4, reply(failure), undefined, recordedAt)
  assert.deepEqual(told(live).at(-1), ['e:4', 'turn-failed'])
})

test('a command that failed before the first message was there is told of until the message is, whose turn tells for itself', () => {
  const early = [turnless(1, reply(failure)), turnless(2, reply(failure))]
  assert.deepEqual(told(new TimelineRows('e', early, 2)), [['e:1', 'turn-failed'], ['e:2', 'turn-failed']])
  assert.equal(new TimelineRows('e', early, 2).isUnasked(), true)
  const asked = new TimelineRows('e', [...early, entry(3, said('hi', 'm1')), turnless(4, reply(failure))], 4)
  assert.deepEqual(told(asked), [['turn-1', 'hi'], ['turn-1', 'turn-failed']])
  assert.equal(asked.isUnasked(), false)
  // What failed further back in a longer conversation follows a message the page does not hold.
  const later = new TimelineRows('e', [turnless(7, reply(failure)), entry(8, said('hi', 'm1'))], 8)
  assert.deepEqual(told(later), [['e:7', 'turn-failed'], ['turn-1', 'hi']])
  assert.equal(new TimelineRows('e', [turnless(7, reply(failure))], 7).isUnasked(), false)
})

test('the end of a turn tells what it used, live and read later, where the daemon tells its tokens', () => {
  const done = [entry(1, said('hi', 'm1')), entry(2, reply('Hello', 'a1'))]
  const metrics = [
    { label: 'Model', value: 'claude-opus-5-6' }, { label: 'Steps', value: '3' }, { label: 'Tokens', value: '12.4K ↑ · 8.3K ↓' }, { label: 'Cache', value: '93%' },
  ]
  const usage = { model: 'claude-opus-5-6', input: '12.4K', output: '8.3K', cacheHit: '93%' }
  const end = { kind: 'turn-end', reason: 'end_turn', modelId: 'claude-opus-5-6' }
  const live = new TimelineRows('e', done, 2, 'turn-1')
  assert.deepEqual(live.complete('turn-1', metrics)?.item, { ...end, usage })
  const read = new TimelineRows('e', [done[0]!, { ...done[1]!, turnMetrics: metrics }], 2)
  for (const rows of [live, read]) assert.deepEqual(publicRows(scripted, rows).at(-1)?.item, { ...end, usage })
  // Codex tells its model alone, which says who answered.
  assert.deepEqual(new TimelineRows('e', done, 2, 'turn-1').complete('turn-1', metrics.slice(0, 1))?.item, end)
})

test('a key an endpoint repeats in its refusal is not shown', () => {
  const rows = new TimelineRows('e', [turnless(1, reply('[System Error] Incorrect API key provided: sk-abcdefghij0123456789. Bearer abcdef0123456789'))], 1)
  const [shown] = publicRows(scripted, rows)
  const message = shown?.item.kind === 'error' ? shown.item.message : ''
  assert.match(message, /^Incorrect API key provided: /u)
  assert.doesNotMatch(message, /0123456789/u)
})

test('what a refused key means goes by the agent\'s own code and the connection', () => {
  const rows = new TimelineRows('e', [turnless(1, reply('[System Error] no\n\ncode: refused\n\nmore'))], 1)
  assert.deepEqual(told(rows), [['e:1', 'login-required']])
  rows.isOwnAccount = false
  assert.deepEqual(told(rows), [['e:1', 'key-refused']])
})

test('a tool row carries what the tool gave back and why it failed', () => {
  const outputOf = (detail: ToolCall['detail'], failed?: unknown) => {
    const call: ToolCall = failed === undefined
      ? tool('completed', detail)
      : { type: 'tool_call', callId: 'call-1', name: 'Bash', status: 'failed', error: failed, detail }
    const item = conversationItem(call, 'e:1')
    return item?.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? [item.update.output, item.update.error] : []
  }
  const plain = (text: string) => ({ text, truncated: false, links: [] })
  assert.deepEqual(outputOf({ type: 'shell', command: 'x' }, 'Exit code 3\nout'), [{ ...plain('out'), exitCode: 3 }, 'Exit code 3\nout'])
  assert.deepEqual(outputOf({ type: 'shell', command: 'x', output: 'out', exitCode: 2 }, { message: 'exit 2' }), [{ ...plain('out'), exitCode: 2 }, 'exit 2'])
  assert.deepEqual(outputOf({ type: 'shell', command: 'x', output: 'Exit code 2\nout', exitCode: 2 }, 'x')[0], { ...plain('out'), exitCode: 2 })
  assert.deepEqual(outputOf({ type: 'shell', command: 'x', output: 'Exit code 9\nout', exitCode: 2 }, 'x')[0], { ...plain('Exit code 9\nout'), exitCode: 2 })
  assert.deepEqual(outputOf({ type: 'search', query: 'q', content: 'a', truncated: true })[0], { ...plain('a'), truncated: true })
  // Nothing is left out, however long it is.
  for (const length of [3999, 4000, 4001, 300_000]) {
    const text = `头${'长'.repeat(length - 3)}中尾`
    const details: ToolCall['detail'][] = [
      { type: 'shell', command: 'x', output: text }, { type: 'read', filePath: 'a', content: text }, { type: 'search', query: 'q', content: text },
      { type: 'fetch', url: 'u', result: text }, { type: 'sub_agent', log: text }, { type: 'unknown', input: {}, output: text },
    ]
    for (const detail of details) assert.deepEqual(outputOf(detail)[0], plain(text))
  }
  assert.deepEqual(outputOf({ type: 'shell', command: 'x', exitCode: 0 }), [{ ...plain(''), exitCode: 0 }, undefined])
  assert.deepEqual(outputOf({ type: 'read', filePath: 'a', content: 'text' }, 'gone'), [plain('text'), 'gone'])
  assert.deepEqual(outputOf({ type: 'read', filePath: 'a' }, { code: 1 }), [undefined, '{"code":1}'])
  assert.deepEqual(outputOf({ type: 'search', query: 'q', filePaths: ['a', 'b'] }), [plain('a\nb'), undefined])
  assert.deepEqual(outputOf({ type: 'search', query: 'q', webResults: [{ title: 'T', url: 'https://x' }] }), [
    { text: '', truncated: false, links: [{ type: 'resource_link', uri: 'https://x', name: 'T' }] }, undefined,
  ])
  assert.deepEqual(outputOf({ type: 'search', query: 'q' }), [undefined, undefined])
  assert.deepEqual(outputOf({ type: 'fetch', url: 'u', result: 'page' }), [plain('page'), undefined])
  assert.deepEqual(outputOf({ type: 'fetch', url: 'u' }), [undefined, undefined])
  assert.deepEqual(outputOf({ type: 'sub_agent', log: 'done' }), [plain('done'), undefined])
  assert.deepEqual(outputOf({ type: 'sub_agent', log: '' }), [undefined, undefined])
  assert.deepEqual(outputOf({ type: 'unknown', input: {}, output: 'raw' }), [plain('raw'), undefined])
  assert.deepEqual(outputOf({ type: 'unknown', input: {}, output: { a: 1 } }), [plain('{\n  "a": 1\n}'), undefined])
  assert.deepEqual(outputOf({ type: 'plan', text: 'p' }), [undefined, undefined])
})

test('a row the daemon merged has the time of its last event, so it ends then and its start is unknown', () => {
  const done = tool('completed', { type: 'plan', text: 'p' })
  const times = (item: Item, turnId: string, seqEnd: number) => {
    const row = new TimelineRows('e', [entry(1, item, turnId, seqEnd)], 9, 'running').held()[0]
    return [row?.startedAt, row?.endedAt]
  }
  assert.deepEqual(times(done, 'running', 1), [recordedAt, undefined])
  assert.deepEqual(times(done, 'running', 4), [undefined, recordedAt])
  assert.deepEqual(times(tool('running', { type: 'plan', text: 'p' }), 'running', 4), [undefined, undefined])
  assert.deepEqual(times(reply('a'), 'running', 4), [undefined, undefined])
  assert.deepEqual(times(reply('a'), 'earlier', 4), [undefined, recordedAt])
})

test('a finished call says when it ended, and the state names the running turn', async () => {
  const rows = new TimelineRows('e', [entry(1, tool('running', { type: 'plan', text: 'p' }))], 1)
  assert.equal(rows.fold(2, tool('running', { type: 'plan', text: 'p' }), 'turn-1', recordedAt + 1).endedAt, undefined)
  assert.equal(rows.fold(3, tool('completed', { type: 'plan', text: 'p' }), 'turn-1', recordedAt + 2).endedAt, recordedAt + 2)
  for (const [startedAt, expected] of [[recorded, { id: 'turn-1', startedAt: recordedAt }], [null, { id: 'turn-1' }]] as const) {
    const { timeline, state, stream } = setup()
    state.agents = [agentSnapshot({ status: 'running', activeTurn: { turnId: 'turn-1', startedAt } })]
    const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
    const baseline = await next(frames)
    assert.deepEqual(baseline.kind === 'baseline' && [baseline.page.state.turn, baseline.page.rows[0]?.order, baseline.page.rows[0]?.startedAt], [expected, 1, recordedAt])
    stream(turnEvent({ type: 'turn_completed', provider: scripted.provider, turnId: 'turn-1' }))
    const end = await nextShown(frames)
    assert.deepEqual(end.kind === 'upsert' && [end.row.startedAt, end.row.endedAt], [startedAt === null ? undefined : recordedAt, recordedAt])
    assert.deepEqual(await nextShown(frames).then(frame => frame.kind === 'state' && frame.state), { turn: null })
    stream(turnEvent({ type: 'turn_started', provider: scripted.provider, turnId: 'turn-2' }))
    assert.deepEqual(await nextShown(frames).then(frame => frame.kind === 'state' && frame.state), { turn: { id: 'turn-2', startedAt: recordedAt } })
    await frames.return?.(undefined)
  }
})

function setup(windowRows = 50, backlogLimit = 100, definition: PaseoAgent = scripted) {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot()]
  paseo.state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, said('hi', 'm1')), entry(2, reply('Hel', 'a1'))], endSeq: 2, hasOlder: true })
  const notes = new CallNotes(scripted)
  const options = new PaseoOptions(doubles.runtime, instance, scripted, noLaunches)
  const commands = new PaseoCommands(doubles.runtime, scripted, usable(scripted), noLaunches)
  const tasks = new PaseoTasks(doubles.runtime, instance, scripted, { windowRows, backlogLimit })
  const reported: unknown[] = []
  const report = (error: unknown) => { reported.push(error) }
  const queue = new PaseoQueue(doubles.runtime, instance, definition, [definition])
  const parts = { limits: { windowRows, backlogLimit }, options, commands, notes, launches: noLaunches, tasks, report, queue }
  const timeline = new PaseoTimeline(doubles.runtime, instance, definition, parts)
  // Most tests watch the history alone. The one about commands opens a Session whose agent runs.
  paseo.state.agents[0]!.status = 'closed'
  return { ...paseo, ...doubles, timeline, notes, options, reported }
}

/** @param frames Followed conversation.
 * @returns Its next frame that is not the agent's commands, which arrive when it has answered.
 */
async function nextShown(frames: AsyncIterator<ConversationFrame>): Promise<ConversationFrame> {
  const frame = await next(frames)
  return frame.kind === 'state' && frame.state.commands ? next(frames) : frame
}

type StreamEvent = Extract<Parameters<ReturnType<typeof setup>['stream']>[0], { type: 'agent_stream' }>['payload']['event']
const turnEvent = (event: StreamEvent) => ({
  type: 'agent_stream' as const, payload: { agentId: 'agent-1', timestamp: recorded, event },
})
const timelineEvent = (seq: number, item: Item, epoch = 'e') => ({
  type: 'agent_stream' as const,
  payload: { agentId: 'agent-1', timestamp: recorded, seq, epoch, event: { type: 'timeline' as const, provider: scripted.provider, item, turnId: 'turn-1' } },
})

test('shows only this workspace, reads files on demand and releases the workspace subscription', async () => {
  const { timeline, state, calls } = setup()
  state.agents = [agentSnapshot({ workspaceId: 'ours', status: 'closed' })]
  const release = vi.fn(async () => {})
  const diffStat = { additions: 2, deletions: 1 }
  const entries = [{ id: 'other', diffStat: { additions: 90, deletions: 88 } }, { id: 'ours', diffStat }]
  calls.observeWorkspaces.mockReturnValue({ ready: Promise.resolve({ entries }), subscribe: () => () => {}, release })
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  assert.equal((await next(frames)).kind, 'baseline')
  const frame = await nextShown(frames)
  assert.deepEqual(frame.kind === 'state' && frame.state.workspaceDiff, diffStat)
  assert.equal(calls.getCheckoutDiff.mock.calls.length, 0)
  await timeline.workspaceFiles(native, reader.signal)
  assert.equal(calls.getCheckoutDiff.mock.calls[0]?.[0], '/work/project')
  reader.abort()
  await frames.return?.(undefined)
  assert.equal(release.mock.calls.length, 1)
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
  stream(timelineEvent(4, hidden))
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
    { type: 'agent_stream' as const, payload: { agentId: 'agent-1', timestamp: recorded, event: { type: 'timeline' as const, provider: scripted.provider, item: reply('x') } } },
  ]) {
    const { timeline, stream, calls } = setup()
    const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
    await next(frames)
    stream({ type: 'agent_stream', payload: { agentId: 'agent-2', timestamp: recorded, seq: 3, epoch: 'e', event: { type: 'timeline', provider: scripted.provider, item: reply('other agent') } } })
    stream(change)
    assert.equal((await next(frames)).kind, 'baseline', JSON.stringify(change))
    assert.equal(calls.fetchAgentTimeline.mock.calls.length, 2)
    await frames.return?.(undefined)
  }
})

test('the first message after such a failure makes the reader start from a fresh window, without the failure', async () => {
  const { timeline, stream, state } = setup()
  const page = (...entries: TimelineEntry[]) => ({ epoch: 'e', entries, endSeq: entries.length, hasOlder: false })
  state.pages.set('agent-1', page(turnless(1, reply(failure))))
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const itemsOf = (frame: ConversationFrame) => frame.kind === 'baseline' && frame.page.rows.map(({ item }) => item.kind)
  assert.deepEqual(itemsOf(await next(frames)), ['error'])
  state.pages.set('agent-1', page(turnless(1, reply(failure)), entry(2, said('hi', 'm1'))))
  stream(timelineEvent(2, said('hi', 'm1')))
  assert.deepEqual(itemsOf(await next(frames)), ['update'])
  await frames.return?.(undefined)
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
  const asked = { id: 'p1', provider: scripted.provider, name: 'AskUserQuestion', kind: 'question' as const, input: { questions: [{ question: 'Which?', options: [{ label: 'A' }] }] } }
  state.agents = [agentSnapshot({ pendingPermissions: [asked] })]
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.page.pending.map(request => request.requestId), ['p1'])
  const event = (body: object) => ({ type: 'agent_stream' as const, payload: { agentId: 'agent-1', timestamp: recorded, event: { provider: scripted.provider, ...body } } }) as never
  const second = { id: 'p2', provider: scripted.provider, name: 'Bash', kind: 'tool' as const }
  state.agents[0]!.pendingPermissions = [asked, second]
  stream(event({ type: 'permission_requested', request: second }))
  const requests = (frame: ConversationFrame) => (frame.kind === 'pending' ? frame.requests.map(request => request.requestId) : undefined)
  assert.deepEqual(requests(await next(frames)), ['p1', 'p2'])
  stream(event({ type: 'permission_resolved', requestId: 'unknown', resolution: { behavior: 'deny' } }))
  state.agents[0]!.pendingPermissions = [second]
  stream(event({ type: 'permission_resolved', requestId: 'p1', resolution: { behavior: 'deny' } }))
  assert.deepEqual(requests(await nextShown(frames)), ['p2'])
  state.agents[0]!.pendingPermissions = []
  stream(event({ type: 'turn_canceled', reason: 'stopped' }))
  // The requests are read again from the agent, which may happen before or after the turn's own frames.
  const ending = [await next(frames), await next(frames), await next(frames)]
  assert.deepEqual(ending.map(frame => frame.kind).sort(), ['pending', 'state', 'upsert'])
  assert.deepEqual(ending.map(requests).filter(found => found !== undefined), [[]])
  assert.deepEqual(ending.find(frame => frame.kind === 'state')?.state, { turn: null })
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

test('folding keeps what it cannot improve on: calls outside the retired range, and unknown details', () => {
  const rows = new TimelineRows('e', [entry(1, tool('running', { type: 'unknown', input: 1, output: null })), entry(3, said('b', 'm2'))], 3)
  assert.deepEqual(rows.retire(3, 4).map(row => row.anchor), [3])
  const unknown = rows.fold(5, tool('completed', { type: 'unknown', input: 2, output: null }), 'turn-1', recordedAt)
  assert.deepEqual(unknown.item.type === 'tool_call' && [unknown.anchor, unknown.item.detail, 'metadata' in unknown.item], [1, { type: 'unknown', input: 2, output: null }, false])
  const known = rows.fold(6, tool('completed', { type: 'shell', command: 'ls', cwd: '/w' }), 'turn-1', recordedAt)
  assert.deepEqual(known.item.type === 'tool_call' && known.item.detail.type, 'shell')
  // A reply with its id does not continue a different reply across a notice.
  const interrupted = new TimelineRows('e', [entry(1, reply('a', 'a1')), entry(2, notice)], 2)
  assert.equal(interrupted.fold(3, reply('b', 'a2'), 'turn-1', recordedAt).anchor, 3)
  assert.equal(new TimelineRows('e', [entry(1, said('s', 'm1'))], 1).fold(2, reply('b', 'a1'), 'turn-1', recordedAt).anchor, 2)
})

test('rows project with their own id as turn when the daemon gives none, and tools show only what they carry', () => {
  const running = conversationItem({ type: 'tool_call', callId: 'c', name: 'Read', status: 'running', error: null, detail: { type: 'read', filePath: 'a' } }, 'e:1')
  assert.deepEqual(running?.kind === 'update' && running.update, {
    sessionUpdate: 'tool_call', toolCallId: 'c', name: 'Read', kind: 'read', status: 'in_progress', detail: { kind: 'read', path: 'a' },
  })
  const quiet = conversationItem({ type: 'tool_call', callId: 'c', name: 'Bash', status: 'completed', error: null, detail: { type: 'shell', command: 'ls', cwd: '/w' } }, 'e:2')
  assert.deepEqual(quiet?.kind === 'update' && 'output' in quiet.update, false)
  assert.deepEqual(conversationItem({ type: 'todo', items: [{ text: 'c', completed: false }] }, 'e:3'), {
    kind: 'update', update: { sessionUpdate: 'plan', entries: [{ content: 'c', priority: 'medium', status: 'pending' }] },
  })
})

test('rows the daemon records without a turn, as of a terminal conversation, belong to the turn the message before them started', async () => {
  const { timeline, state } = setup()
  const items = [said('hi', 'm1'), thought('hm'), reply('hello', 'a1'), said('more', 'm2'), reply('sure', 'a2')]
  const imported = items.map((item, index) => ({ timestamp: recorded, seqStart: index + 1, seqEnd: index + 1, item }))
  state.pages.set('agent-1', { epoch: 'e', entries: imported, endSeq: 5, hasOlder: false })
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.deepEqual(baseline.kind === 'baseline' && baseline.page.rows.map(row => row.turn), ['e:1', 'e:1', 'e:1', 'e:4', 'e:4'])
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

test('history before the window comes as finished rows, and a row of replaced or foreign history is refused', async () => {
  const { timeline, calls, state } = setup()
  const reader = new AbortController()
  const row = (id: string) => brandString<ItemId>(id)
  state.pages.set('agent-1', { epoch: 'e', entries: [entry(3, said('old', 'm0'), 'turn-0'), entry(4, tool('running', { type: 'shell', command: 'ls' }), 'turn-0')], endSeq: 4, hasOlder: false })
  const page = await timeline.earlier(native, row('e:9'), reader.signal)
  assert.deepEqual([page.rows.map(({ id, order, turn }) => [id, order, turn]), page.hasEarlier], [[['e:3', 3, 'turn-0'], ['e:4', 4, 'turn-0']], false])
  assert.deepEqual(calls.fetchAgentTimeline.mock.calls[0], ['agent-1', { direction: 'before', cursor: { epoch: 'e', seq: 9 }, limit: 50, wholeTurns: true }])
  await assert.rejects(timeline.earlier(native, row('before-rewind:9'), reader.signal), { code: 'stale' })
  for (const id of ['', 'e:', 'e:x', ':4', 'none']) {
    await assert.rejects(timeline.earlier(native, row(id), reader.signal), { code: 'invalid' }, id)
  }
  await assert.rejects(timeline.earlier({ ...native, instance: brandString<InstanceId>('other') }, row('e:9'), reader.signal), { code: 'not-found' })
})

test('a search gives each matching message by the place of its row, however many chunks the reply came in, and where to go on', async () => {
  const { timeline, calls, state } = setup()
  const { signal } = new AbortController()
  // The second reply was put together from the events 5 to 9, with a notice among them.
  const entries = [entry(1, said('h', 'm1')), entry(2, reply('h', 'a1'), 'turn-1', 4), entry(5, reply('h', 'a2'), 'turn-1', 9), entry(6, notice)]
  state.pages.set('agent-1', { epoch: 'e', entries, endSeq: 9, hasOlder: false })
  state.matches = { locations: [{ seq: 1, role: 'user' }, { seq: 4, role: 'assistant' }, { seq: 9, role: 'assistant' }, { seq: 12, role: 'user' }], nextCursor: 12 }
  assert.deepEqual(await timeline.search(native, { query: 'h' }, signal), {
    matches: [{ order: 1, role: 'user' }, { order: 2, role: 'agent' }, { order: 5, role: 'agent' }], next: 12,
  })
  const reads = calls.fetchAgentTimeline.mock.calls.map(([, options]) => ('cursor' in options ? options.cursor.seq : options.direction))
  assert.deepEqual(reads, ['tail', 13], 'one read places every message in it')
  state.matches = { locations: [], nextCursor: null }
  assert.deepEqual(await timeline.search(native, { query: 'h', from: 2 }, signal), { matches: [] })
  assert.deepEqual(calls.searchAgentTimeline.mock.calls.map(([options]) => options), [{ agentId: 'agent-1', query: 'h' }, { agentId: 'agent-1', query: 'h', cursor: 2 }])
})

test('a pause sent for a change of the mode is not found, and what is found or read around it has its row', async () => {
  const { timeline, state } = setup()
  const { signal } = new AbortController()
  const turnless = (seq: number, item: Item): TimelineEntry => ({ timestamp: recorded, seqStart: seq, seqEnd: seq, item })
  const entries = [
    entry(1, said('goal', 'm1')), entry(2, reply('one goal', 'a1')), turnless(3, said('/goal pause', 'oa-goal-pause-1')),
    entry(4, reply(' or two goals', 'a1')), turnless(5, reply('no goal exists')),
  ]
  state.pages.set('agent-1', { epoch: 'e', entries, endSeq: 5, hasOlder: false })
  const found = ([[1, 'user'], [2, 'assistant'], [3, 'user'], [4, 'assistant'], [5, 'assistant']] as const).map(([seq, role]) => ({ seq, role }))
  state.matches = { locations: found, nextCursor: null }
  // Both parts of the reply are one row.
  assert.deepEqual(await timeline.search(native, { query: 'goal' }, signal), {
    matches: [{ order: 1, role: 'user' }, { order: 2, role: 'agent' }, { order: 2, role: 'agent' }],
  })
  // The reader's page began at the command, inside the reply.
  const { rows } = await timeline.earlier(native, brandString<ItemId>('e:4'), signal)
  assert.deepEqual(rows.map(({ order }) => order), [1, 2])
  assert.ok(JSON.stringify(rows).includes('one goal') && !JSON.stringify(rows).includes('or two goals'))
})

test('a failed tool shows its own words, not the envelope they came in', () => {
  const failed = (error: unknown): Item => ({ type: 'tool_call', callId: 'c', name: 'Bash', status: 'failed', error, detail: { type: 'shell', command: 'x' } })
  const shown = (error: unknown) => {
    const item = conversationItem(failed(error), 'r')
    return item?.kind === 'update' && item.update.sessionUpdate === 'tool_call' ? item.update.error : undefined
  }
  assert.equal(shown({ type: 'tool_result', content: 'Permission request denied', is_error: true }), 'Permission request denied')
  assert.equal(shown({ message: 'broken', content: 'x' }), 'broken')
  assert.equal(shown({ content: [1] }), '{"content":[1]}')
})

test('a long approval wait counts through completion, failure or cancellation, including after a restart', async () => {
  for (const event of [
    { type: 'turn_completed' }, { type: 'turn_failed', error: 'No quota' }, { type: 'turn_canceled', reason: 'Stop' },
  ] as const) {
    const live = setup()
    const frames = live.timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
    await next(frames)
    const turn = { provider: scripted.provider, turnId: 'turn-1' }
    live.stream(turnEvent({ ...turn, type: 'turn_started' }))
    await next(frames)
    const endedAt = recordedAt + 3_613_000
    const ending = turnEvent({ ...turn, ...event })
    live.stream({ ...ending, payload: { ...ending.payload, timestamp: new Date(endedAt).toISOString() } })
    const end = await next(frames)
    assert.equal(end.kind, 'upsert')
    assert.equal(end.row.startedAt, recordedAt)
    assert.equal(end.row.endedAt, endedAt)
    assert.equal((await next(frames)).kind, 'state')
    await frames.return?.(undefined)
    const restarted = setup()
    restarted.state.agents[0]!.metadata = live.state.agents[0]!.metadata
    const history = restarted.timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
    const initial = await next(history)
    assert.deepEqual(initial.kind === 'baseline' && initial.page.rows.at(-1), end.row)
    await history.return?.(undefined)
  }
})

test('a stopped turn ends with a row before the turn is over, and later readers find it in the same place', async () => {
  const { timeline, stream, state, calls } = setup()
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  await next(frames)
  const end = { id: 'e:turn-1:end', turn: 'turn-1', order: 2.5, endedAt: recordedAt, item: { kind: 'turn-end', reason: 'cancelled' } }
  stream(turnEvent({ type: 'turn_canceled', provider: scripted.provider, reason: 'interrupted' }))
  assert.deepEqual(await next(frames), { cursor: '1:e:2', kind: 'upsert', row: end })
  assert.deepEqual(await next(frames), { cursor: '1:e:2', kind: 'state', state: { turn: null } })
  // Whoever stopped it, the turn is marked, so that a later reader sees the same.
  assert.deepEqual(calls.setAgentMetadata.mock.calls, [['agent-1', { ...stoppedTurn({}, 'turn-1'), 'oa.turnTime.turn-1': { endedAt: recordedAt } }]])
  // Going back to before the turn takes its end away with it.
  stream({ type: 'agent.timeline.rewind', payload: { agentId: 'agent-1', epoch: 'e', seq: 3, retireFromSeq: 1 } })
  const retired = [await next(frames), await next(frames), await next(frames)]
  assert.deepEqual(retired.map(frame => frame.kind === 'retire' && frame.id), ['e:1', 'e:2', 'e:turn-1:end'])
  reader.abort()

  state.agents[0]!.metadata = { ...state.agents[0]!.metadata, ...stoppedTurn({}, 'elsewhere') }
  state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, said('hi', 'm1')), entry(2, reply('Hel', 'a1')), entry(3, said('go on', 'm2'), 'turn-2')], endSeq: 3, hasOlder: false })
  const later = new AbortController()
  const baseline = await next(timeline.follow(native, undefined, later.signal)[Symbol.asyncIterator]())
  assert.deepEqual(baseline.kind === 'baseline' && baseline.page.rows.map(row => [row.id, row.order]), [['e:1', 1], ['e:2', 2], ['e:turn-1:end', 2.5], ['e:3', 3]])
  const page = await timeline.earlier(native, brandString<ItemId>('e:9'), later.signal)
  assert.deepEqual(page.rows[2], end)
  later.abort()
})

test('a row without a turn that follows a stopped one moves the end of the turn behind it, for the reader watching too', async () => {
  const { timeline, stream } = setup()
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  await next(frames)
  stream(turnEvent({ type: 'turn_canceled', provider: scripted.provider, reason: 'interrupted' }))
  await next(frames)
  await next(frames)
  const { event, ...payload } = timelineEvent(3, notice).payload
  stream({ type: 'agent_stream', payload: { ...payload, event: { ...event, turnId: undefined } } } as never)
  const shown = [await next(frames), await next(frames)]
  assert.deepEqual(shown.map(frame => frame.kind === 'upsert' && [frame.row.id, frame.row.order]), [['e:3', 3], ['e:turn-1:end', 3.5]])
  reader.abort()
})

test('a request made as its turn ends stays open until the daemon no longer has it', async () => {
  const { timeline, stream, state } = setup()
  const plan = { id: 'p1', provider: scripted.provider, name: 'Plan', kind: 'plan' as const, input: { plan: '1. do it' } }
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  await next(frames)
  const requests = (frame: ConversationFrame) => (frame.kind === 'pending' ? frame.requests.map(({ requestId }) => requestId) : undefined)
  state.agents[0]!.pendingPermissions = [plan]
  stream(turnEvent({ type: 'permission_requested', provider: scripted.provider, request: plan }))
  assert.deepEqual(requests(await next(frames)), ['p1'])
  stream(turnEvent({ type: 'turn_completed', provider: scripted.provider }))
  assert.equal((await next(frames)).kind, 'upsert')
  assert.equal((await next(frames)).kind, 'state')
  // The next turn's end shows that nothing took it away before.
  state.agents[0]!.pendingPermissions = []
  stream(turnEvent({ type: 'turn_completed', provider: scripted.provider }))
  const after = [requests(await next(frames)), requests(await next(frames))]
  assert.deepEqual(after.filter(found => found !== undefined), [[]])
  reader.abort()
})

test('a call the user refused says so, for the reader watching and for later ones, unlike one that failed or was refused for the user', async () => {
  const { timeline, stream, state, notes } = setup()
  const failed: Item = { ...tool('running', { type: 'shell', command: 'ls' }), status: 'failed', error: { message: 'Permission request denied' } }
  const outcomeOf = (frame: ConversationFrame) => (frame.kind === 'upsert' && frame.row.item.kind === 'update' && 'outcome' in frame.row.item.update
    ? frame.row.item.update.outcome : undefined)
  const request = { id: 'p1', provider: scripted.provider, name: 'Bash', kind: 'tool' as const, metadata: { toolUseId: 'call-1' } }
  const denied = turnEvent({ type: 'permission_resolved', provider: scripted.provider, requestId: 'p1', resolution: { behavior: 'deny' } })
  for (const isUsers of [false, true]) {
    if (isUsers) notes.add('agent-1', request, true)
    state.agents[0]!.pendingPermissions = [request]
    const reader = new AbortController()
    const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
    await next(frames)
    stream(timelineEvent(3, failed))
    assert.equal((await next(frames)).kind, 'upsert')
    state.agents[0]!.pendingPermissions = []
    stream(denied)
    if (isUsers) assert.equal(outcomeOf(await next(frames)), 'denied')
    assert.equal((await next(frames)).kind, 'pending')
    // What the agent reports of the call afterwards keeps it.
    stream(timelineEvent(4, { ...failed, error: 'again' }))
    assert.equal(outcomeOf(await next(frames)), isUsers ? 'denied' : undefined)
    reader.abort()
  }
  const restarted = setup()
  restarted.state.agents[0]!.metadata = { 'oa.call.call-1': { refused: true } }
  restarted.state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, said('hi', 'm1')), entry(2, failed)], endSeq: 2, hasOlder: false })
  const later = new AbortController()
  const baseline = await next(restarted.timeline.follow(native, undefined, later.signal)[Symbol.asyncIterator]())
  const row = baseline.kind === 'baseline' ? baseline.page.rows[1]?.item : undefined
  assert.deepEqual(row?.kind === 'update' && 'outcome' in row.update && row.update.outcome, 'denied')
  later.abort()
})

test('a search that asked says where it looks, for the reader watching and for later ones, and a doubtful directory is left out', async () => {
  const { timeline, stream } = setup()
  const search: Item = { type: 'tool_call', callId: 'call-1', name: 'Grep', status: 'running', error: null, detail: { type: 'search', query: 'token', toolName: 'grep' } }
  const scope = { path: '/etc' }
  const request = { id: 'p1', provider: scripted.provider, name: 'Grep', kind: 'tool' as const, input: { scope }, metadata: { toolUseId: 'call-1' } }
  const shown = { kind: 'search', where: 'contents', query: 'token', ...scope }
  const detailOf = (row: { item: unknown } | undefined) => (row?.item as { update: { detail: unknown } } | undefined)?.update.detail
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  await next(frames)
  stream(timelineEvent(3, search))
  await next(frames)
  stream(turnEvent({ type: 'permission_requested', provider: scripted.provider, request }))
  const upsert = await next(frames)
  assert.deepEqual(upsert.kind === 'upsert' && detailOf(upsert.row), shown)
  assert.equal((await next(frames)).kind, 'pending')
  reader.abort()
  for (const kept of [{ pendingPermissions: [request] }, { metadata: { 'oa.call.call-1': { scope } } }]) {
    const later = setup()
    Object.assign(later.state.agents[0]!, kept)
    later.state.pages.set('agent-1', { epoch: 'e', entries: [entry(1, search)], endSeq: 1, hasOlder: false })
    const leaving = new AbortController()
    const baseline = await next(later.timeline.follow(native, undefined, leaving.signal)[Symbol.asyncIterator]())
    assert.deepEqual(baseline.kind === 'baseline' && detailOf(baseline.page.rows[0]), shown)
    leaving.abort()
  }
  const command: Item = { type: 'tool_call', callId: 'c', name: 'Bash', status: 'running', error: null, detail: { type: 'shell', command: 'ls', cwd: '/made/up' } }
  assert.deepEqual(detailOf({ item: itemOf(command, 'r', { ...scripted, namesCommandDirectory: false, isOwnAccount: true, notes: new Map() }) }), { kind: 'exec', command: 'ls' })
})

test('the settings and the context in use follow the daemon, and nothing is sent for a hint that changes nothing', async () => {
  const { timeline, state, listeners, calls } = setup()
  state.agents[0]!.lastUsage = { contextWindowUsedTokens: 10, contextWindowMaxTokens: 200, totalCostUsd: 0.5 }
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  const baseline = await next(frames)
  assert.ok(baseline.kind === 'baseline')
  const { usage, config } = baseline.page.state
  assert.deepEqual(usage, { used: 10, size: 200, cost: { amount: 0.5, currency: 'USD' } })
  assert.deepEqual(config?.map(({ id, currentValue }) => [id, currentValue]), [['mode', 'default'], ['model', 'opus'], ['plan_mode', false]])
  const update = { type: 'agent_update', agentId: 'agent-1', payload: { kind: 'remove', agentId: 'agent-1' } } as const
  const later = next(frames)
  for (const listener of listeners) listener(update)
  await vi.waitFor(() => { assert.equal(calls.fetchAgent.mock.calls.length, 1) })
  state.agents[0]!.currentModeId = 'plan'
  for (const listener of listeners) listener(update)
  const changed = await later
  assert.deepEqual(changed.kind === 'state' && changed.state.config?.map(({ currentValue }) => currentValue), ['default', 'opus', true])
  await frames.return?.(undefined)
})

test('commands come once the running agent answers, and one that cannot is only reported', async () => {
  const command = { name: 'review', description: 'Review', argumentHint: '<pr>', kind: 'skill' as const }
  const { timeline, state } = setup()
  Object.assign(state, { commands: [command] })
  state.agents[0]!.status = 'idle'
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  assert.deepEqual(await next(frames).then(frame => frame.kind === 'state' && frame.state), {
    commands: [
      { name: 'clear', aliases: ['new'], kind: 'command', runner: 'app', action: 'new-session' },
      { name: 'exit', aliases: ['quit', 'q'], kind: 'command', runner: 'app', action: 'close' },
      { name: 'review', aliases: [], description: 'Review', input: { hint: '<pr>' }, kind: 'skill', runner: 'agent' },
    ],
  })
  await frames.return?.(undefined)
  const failing = setup()
  failing.state.agents[0]!.status = 'idle'
  failing.state.commandsError = 'no process'
  const leaving = new AbortController()
  const silent = failing.timeline.follow(native, undefined, leaving.signal)[Symbol.asyncIterator]()
  await next(silent)
  const ended = silent.next()
  await vi.waitFor(() => { assert.equal(failing.reported.length, 1) })
  leaving.abort()
  assert.equal((await ended).done, true)
})

test('opening a Session on a command of its connection does not start it for its commands, which come once it works on a turn', async () => {
  const work = { id: brandString<SupplierId>('work'), label: 'Work', models: [], environment: () => Promise.resolve({}), command: ['/nowhere/launch'] as const }
  const { timeline, state, calls, listeners } = setup(50, 100, { ...scripted, suppliers: [work] })
  Object.assign(state, { commands: [{ name: 'review', description: '', argumentHint: '' }] })
  const agent = state.agents[0]!
  Object.assign(agent, { status: 'idle', metadata: { ...agent.metadata, 'oa.supplierId': work.id } })
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  const later = next(frames)
  await new Promise(setImmediate)
  assert.equal(calls.listCommands.mock.calls.length, 0)
  agent.status = 'running'
  for (const listener of listeners) listener({ type: 'agent_update', agentId: 'agent-1', payload: { kind: 'remove', agentId: 'agent-1' } })
  assert.ok(await later)
  await vi.waitFor(() => { assert.equal(calls.listCommands.mock.calls.length, 1) })
  await frames.return?.(undefined)
})

test('a message that joins a running turn says so', () => {
  const rows = new TimelineRows('e', [entry(1, said('go', 'm1')), entry(2, reply('on it', 'a1')), entry(3, said('also this', 'm2'))], 3)
  assert.deepEqual(rows.held().map(({ isSteered }) => isSteered), [false, false, true])
})

test('a call that asks the user tells the questions and answers alone, not what the agent sent or got back', () => {
  const raw = { type: 'unknown', input: { questions: ['raw'] }, output: 'raw answer' } as const
  const asked: Item = { ...tool('completed', raw), name: 'ask', metadata: { questions: ['Which?'], answers: ['Red'] } }
  assert.deepEqual(conversationItem(asked, 'e:1'), { kind: 'update', update: {
    sessionUpdate: 'tool_call', toolCallId: 'call-1', name: 'ask', kind: 'other', status: 'completed',
    detail: { kind: 'question', questions: [{ text: 'Which?', answers: ['Red'] }] },
  } })
  assert.ok(JSON.stringify(conversationItem(tool('completed', raw), 'e:1')).includes('raw answer'))
})

test('what a stopped turn still writes goes before its end, and a mark that cannot be kept is reported', async () => {
  const { timeline, stream, calls, reported } = setup()
  calls.setAgentMetadata.mockRejectedValueOnce(new Error('disk full'))
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  stream(turnEvent({ type: 'turn_canceled', provider: scripted.provider, reason: 'interrupted' }))
  await next(frames)
  await next(frames)
  stream(timelineEvent(3, tool('completed', { type: 'plan', text: 'p' })))
  const rows = [await next(frames), await next(frames)]
  assert.deepEqual(rows.map(frame => frame.kind === 'upsert' && [frame.row.id, frame.row.order]), [['e:3', 3], ['e:turn-1:end', 3.5]])
  assert.equal(reported.length, 1)
  await frames.return?.(undefined)
})

test('a mark that the closing of the connection cut off is no fault', async () => {
  const { timeline, stream, calls, reported, leases } = setup()
  const writing = Promise.withResolvers<never>()
  calls.setAgentMetadata.mockReturnValueOnce(writing.promise)
  const reader = new AbortController()
  const frames = timeline.follow(native, undefined, reader.signal)[Symbol.asyncIterator]()
  await next(frames)
  stream(turnEvent({ type: 'turn_completed', provider: scripted.provider, turnId: 'turn-1' }))
  await next(frames)
  await vi.waitFor(() => { assert.equal(calls.setAgentMetadata.mock.calls.length, 1) })
  // In the order of the runtime's own stop: the connection is given up, then its client is closed.
  leases.at(-1)!.lost.abort()
  writing.reject(new Error('Daemon client closed'))
  await new Promise(setImmediate)
  assert.deepEqual(reported, [])
  reader.abort()
  await frames.return?.(undefined)
})

test('the start and the end of a compaction are one row, live and in the history', () => {
  const start: Item = { type: 'compaction', status: 'loading' }
  const end: Item = { type: 'compaction', status: 'completed', trigger: 'manual', preTokens: 900 }
  const live = new TimelineRows('e', [entry(1, start)], 1)
  assert.equal(live.fold(2, end, 'turn-1', recordedAt).anchor, 1)
  const reopened = new TimelineRows('e', [entry(1, start), entry(2, end)], 2)
  for (const rows of [live, reopened]) {
    assert.deepEqual(rows.held().map(({ anchor, item }) => [anchor, item]), [[1, end]])
  }
  // A second one is a row of its own, and so is an end whose start is not held.
  assert.equal(live.fold(3, start, 'turn-2', recordedAt).anchor, 3)
  assert.equal(new TimelineRows('e', [entry(5, end)], 5).held().length, 1)
})

test('a compaction cut short by a stop no longer runs', async () => {
  const { timeline, stream } = setup()
  const frames = timeline.follow(native, undefined, new AbortController().signal)[Symbol.asyncIterator]()
  await next(frames)
  stream(timelineEvent(3, { type: 'compaction', status: 'loading' }))
  const statusOf = (frame: ConversationFrame) => (
    frame.kind === 'upsert' && frame.row.item.kind === 'update' && 'compactionId' in frame.row.item.update && frame.row.item.update.status
  )
  assert.equal(statusOf(await next(frames)), 'in_progress')
  stream(turnEvent({ type: 'turn_canceled', provider: scripted.provider, reason: 'interrupted' }))
  assert.equal(statusOf(await next(frames)), 'cancelled')
  await frames.return?.(undefined)
})
