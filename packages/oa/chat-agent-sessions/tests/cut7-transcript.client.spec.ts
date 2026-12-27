/** One script through a live subscription and through a projected history read. */
import { describe, expect, it } from 'vitest'
import { claude } from './support/cut7-claude.client.ts'
import { codex } from './support/cut7-codex.client.ts'
import { agentSnapshot, createFakeBackend, timelinePage, timelineRow } from '@openatelier/backend-client/testing'
import type { AgentTimelineItem, ToolCallDetail, ToolCallTimelineItem } from '@openatelier/backend-contract'
import { TimelineFold } from '../src/client/timeline-sync/fold.ts'
import { TimelineSync } from '../src/client/timeline-sync/sync.ts'
import { TurnLog } from '../src/client/timeline-sync/turns.ts'
import { RowTranscript, earlierTurns } from '../src/client/transcript/timeline-transcript.ts'
import { timelineDictionaries } from '../src/client/transcript/locales.ts'
import { translateTool } from '../src/client/transcript/timeline-tool-call.ts'
import { changedFiles } from '../src/client/transcript/timeline-changes.ts'

const words = timelineDictionaries.zh
const options = { words, model: { provider: 'claude', model: 'test-model' } }
const question = { type: 'user_message', text: 'go', messageId: 'sent', clientMessageId: 'local' } as const
const reply = { type: 'assistant_message', text: 'answer', messageId: 'message' } as const
const thought = { type: 'reasoning', text: '思考原文\n第二行' } as const
const shell = { type: 'shell', command: 'pwd', cwd: '/work', output: 'Exit code 2\nline two', exitCode: 2 } as const
const notice = { type: 'notification', level: 'error', message: 'warning' } as const
const plugin = { type: 'plugin', id: 'one', pluginId: 'test', kind: 'example', version: 1, data: { ok: true } } as const
const moved = {
  type: 'provider_switch', fromProvider: 'claude', toProvider: 'codex', fromModel: 'first', toModel: 'second',
  context: { includedItems: 2, truncated: true, charCount: 30, budgetChars: 30 },
} as const
const search = {
  type: 'search', toolName: 'grep', query: 'hello', content: 'hello there', filePaths: ['src/file.ts'], annotations: ['remark'],
  numFiles: 2, numMatches: 3, durationMs: 4, truncated: true,
} satisfies ToolCallDetail
const fetch = { type: 'fetch', url: 'https://example.com', result: 'content', code: 200, codeText: 'OK', bytes: 100, durationMs: 5 } as const
const call = (detail: ToolCallDetail): ToolCallTimelineItem => ({
  type: 'tool_call', callId: 'tool', name: detail.type, status: 'completed', error: null, detail,
})
const details: ToolCallDetail[] = [
  shell, { type: 'read', filePath: 'a', offset: 5, content: 'one\ntwo' },
  { type: 'edit', filePath: 'a', oldString: 'before', newString: 'after' }, { type: 'write', filePath: 'b', content: 'new' },
  search, fetch, { type: 'worktree_setup', worktreePath: '/work', branchName: 'test', log: 'preparing', commands: [], truncated: true },
  { type: 'sub_agent', description: 'child', childSessionId: 'child', log: 'result' }, { type: 'plain_text', text: 'note' },
  { type: 'plan', text: 'proposal' }, { type: 'unknown', input: { x: 1 }, output: { ok: true } },
]
const contents: AgentTimelineItem[] = [
  question, reply, thought, call(shell), { type: 'todo', items: [{ text: 'read', completed: false }] },
  { type: 'error', message: 'error notice' }, notice, { type: 'compaction', status: 'completed', preTokens: 42 }, plugin, moved,
]

function draw(items: AgentTimelineItem[], turns = new TurnLog()) {
  const page = timelinePage(items)
  const rows = new TimelineFold().foldRows(page.epoch, page.entries)
  const transcript = new RowTranscript(options)
  const view = transcript.open(rows, turns)
  return { ...view, transcript, rows }
}

async function compare(item: AgentTimelineItem, chunks: AgentTimelineItem[]) {
  const fake = createFakeBackend()
  fake.answer('timeline.fetch', () => timelinePage([item]))
  const { timeline } = fake.backend.host(fake.hostId)
  const page = await timeline.fetch('agent-1', { direction: 'tail' })
  const stream = new TimelineSync('agent-1')
  const watch = stream.open(timeline)
  const sender = fake.watches('timeline.watch')[0]
  if (!sender) throw new Error('Missing subscription')
  for (const [index, chunk] of chunks.entries()) sender.update(timelineRow(chunk, index + 1))
  const fold = new TimelineFold()
  try {
    for await (const change of watch) {
      stream.watch(change)
      fold.foldRows(page.epoch, stream.entries)
      if (stream.entries.length === chunks.length) break
    }
  } finally {
    watch.dispose()
  }
  const log = new TurnLog()
  const live = new RowTranscript(options).open(fold.foldRows(page.epoch, stream.entries), log)
  const restored = new RowTranscript(options).open(new TimelineFold().foldRows(page.epoch, page.entries), log)
  expect(live).toEqual(restored)
  expect(live.events.some(event => event.type === 'assistant/message')).toBe(item.type === 'assistant_message' || item.type === 'reasoning')
  if (item.type === 'tool_call') expect(live.events.filter(event => event.type === 'tool/result')).toHaveLength(1)
}

describe('live and history parity', () => {
  it.each(contents)('renders $type', async (item) => {
    if (item.type === 'assistant_message' || item.type === 'reasoning') {
      return compare(item, [{ ...item, text: item.text.slice(0, 2) }, { ...item, text: item.text.slice(2) }])
    }
    return compare(item, [item])
  })
  it.each(details)('renders $type tool details', async (detail) => {
    const tool = call(detail)
    await compare(tool, [{ ...tool, status: 'running', error: null }, tool])
  })
})

it('keeps counters, timings, status, annotations, paths and actual shell output in the expanded result', () => {
  const output = (detail: ToolCallDetail) => translateTool(call(detail), options).result?.text
  for (const text of ['hello there', 'src/file.ts', 'remark', '2', '3', '4', words.truncated]) expect(output(search)).toContain(text)
  for (const text of ['200 OK', '100', '5', 'content']) expect(output(fetch)).toContain(text)
  expect(output(shell)).toBe('Exit code 2\nline two\n[exit code: 2]')
  expect(output({ ...shell, exitCode: null })).toContain('[exit code: null]')
  expect(output({ type: 'unknown', input: {}, output: 'raw' })).toBe('raw')
})

it('keeps mixed read lines and distinguishes an unreported write from an empty write', () => {
  const read = translateTool(call({ type: 'read', filePath: 'a', content: '1→line\nplain' }), options)
  expect(read.result?.meta.lines).toEqual([{ number: 1, text: '1→line' }, { number: 2, text: 'plain' }])
  const save = translateTool(call({ type: 'write', filePath: 'a' }), options)
  expect(save.args).not.toHaveProperty('content')
  expect(changedFiles({ cwd: '/work', changes: [{ path: 'a', before: null }] })).toMatchObject([{ path: 'a', hunks: [] }])
  expect(translateTool(call({ type: 'write', filePath: 'a', content: '' }), options).args.content).toBe('')
})

it('opens a child only for an owned MCP operation with a known id and never guesses from arbitrary text', () => {
  const tool = call({ type: 'unknown', input: { title: 'test' }, output: { agentId: 'child' } })
  const own = { ...tool, mcp: { server: 'paseo', tool: 'create_agent' } }
  const context = { ...options, conversations: new Set(['child']) }
  expect(translateTool(own, context).args.childSessionId).toBe('child')
  expect(translateTool(own, options).args.childSessionId).toBeUndefined()
  expect(translateTool(tool, context).args.childSessionId).toBeUndefined()
  expect(translateTool({ ...own, detail: { type: 'unknown', input: {}, output: 'agentId: child' } }, context).args.childSessionId).toBeUndefined()
})

it('leaves a submitted plan undecided and does not expose metadata answers', () => {
  const plan = call({ type: 'plan', text: 'proposal' })
  expect(translateTool(plan, options).result?.meta.outcome).toBe('submitted')
  expect(translateTool({ ...plan, metadata: { approved: false } }, options).result?.meta.outcome).toBe('rejected')
  const ask = { ...call({ type: 'unknown', input: {}, output: 'CLI text' }), name: 'request_user_input',
    metadata: { questions: [{ question: 'which?' }], answers: { id: 'hidden' } } }
  expect(JSON.stringify(translateTool(ask, options))).not.toContain('hidden')
  expect(translateTool(ask, options)).toMatchObject({ args: { questions: [{ question: 'which?' }] }, result: { text: 'CLI text' } })
})

it('shows only the original error and separates notices and real assistant messages', () => {
  const { events } = draw([question, notice, { type: 'error', message: 'not terminal' }, reply,
    { type: 'assistant_message', text: '[System Error] No allowance.\n\ncode: usageLimitExceeded\n\ndetail' }])
  expect(events.filter(event => event.type === 'turn/end')).toMatchObject([{ data: { reason: { kind: 'error', error: {
    reason: 'No allowance.', message: '', original: 'code: usageLimitExceeded\n\ndetail',
  } } } }])
  expect(events.filter(event => event.type === 'oa-agent/notice')).toHaveLength(2)
  expect(JSON.stringify(events)).not.toContain('[System Error]')
  expect(draw([{ ...reply, text: '[System Error] quoted' }]).events).toContainEqual(expect.objectContaining({ type: 'assistant/message' }))
})

it('preserves Codex reasoning, human echo identity, turn metrics and authors through switches', () => {
  const metrics = [{ label: 'Custom', value: 'raw text' }]
  const entries = timelinePage([question, reply, moved, { ...question, clientMessageId: 'next' }, thought, reply,
    { ...moved, fromProvider: 'codex', toProvider: 'claude', fromModel: 'second', toModel: 'last' },
    { ...question, clientMessageId: 'third' }, reply]).entries.map((entry, index) => ({ ...entry,
    provider: index >= 2 && index <= 5 ? 'codex' : 'claude', turnMetrics: entry.item.type === 'assistant_message' ? metrics : undefined,
  }))
  const transcript = new RowTranscript(options, { seq: 1, turn: 1 })
  const { events } = transcript.open(new TimelineFold().foldRows('e', entries), new TurnLog())
  expect(events.find(event => event.type === 'user/message')).toMatchObject({ data: { id: 'local' } })
  expect(JSON.stringify(events)).toContain('思考原文')
  expect([...transcript.authors.values()].map(author => author.model)).toEqual(['first', 'second', 'last'])
  expect([...transcript.usages.values()]).toContainEqual(metrics)
  expect(events.filter(event => event.type === 'turn/end')).toHaveLength(3)
})

it('streams longer and rewritten active text, settles a tool once, and redraws only invalidated content', () => {
  const log = new TurnLog()
  log.snapshot(agentSnapshot({ activeTurn: { turnId: 'active', startedAt: null } }))
  const rows = (items: AgentTimelineItem[], epoch = 'a') => new TimelineFold().foldRows(epoch,
    timelinePage(items).entries.map(row => ({ ...row, turnId: 'active' })))
  const transcript = new RowTranscript(options)
  const start = transcript.open(rows([question, reply]), log)
  expect(start.assistantStream.activeAttempt).toBeDefined()
  const longer = { ...reply, text: 'answer!' }
  expect(transcript.update(rows([question, longer]), log)).toMatchObject([{ frame: { chunk: { type: 'text-delta', text: '!' } } }])
  expect(transcript.update(rows([question, thought]), log)).toBeUndefined()
  expect(transcript.update(rows([question, { ...reply, text: 'new' }]), log)).toMatchObject([{ frame: { chunk: { type: 'block-end' } } }])
  const tool = call(shell)
  const progress = transcript.update(rows([question, reply, { ...tool, status: 'running', error: null }]), log)
  expect(progress?.some(frame => frame.type === 'event' && frame.event.type === 'tool/call')).toBe(true)
  const settled = transcript.update(rows([question, reply, tool]), log)
  expect(settled).toMatchObject([{ event: { type: 'tool/result' } }, { event: { type: 'step/end' } }])
  expect(transcript.update(rows([question, reply, tool]), log)).toEqual([])
  expect(transcript.update(rows([question, longer, tool]), log)).toBeUndefined()
  expect(transcript.update(rows([question, reply, tool], 'b'), log)).toBeUndefined()
  expect(transcript.update(rows([question]), log)).toBeUndefined()
})

it('marks interrupted and imported turns differently, with adjacent DSH numbers on prepend', () => {
  const rows = new TimelineFold().foldRows('a', timelinePage([question, reply]).entries.map(row => ({ ...row, turnId: 'run' })))
  const log = new TurnLog()
  log.snapshot(agentSnapshot({ activeTurn: { turnId: 'run', startedAt: null } }))
  log.connection('online')
  log.connection('reconnecting')
  log.snapshot(agentSnapshot())
  const earlier = earlierTurns(options, rows, log, { seq: 50, turn: 7 }, true)
  expect(earlier.events.at(-1)).toMatchObject({ seq: 49, data: { turn: 6, reason: { kind: 'interrupted' } } })
  expect(earlier.interruptions.has(6)).toBe(true)
  expect(draw([question, reply]).events.at(-1)).toMatchObject({ data: { reason: { kind: 'unknown' } } })
})

it('updates the running tool arguments before the result even if the first command was empty', () => {
  const log = new TurnLog()
  log.prompt('turn')
  const rows = (tool: ToolCallTimelineItem) => new TimelineFold().foldRows('e',
    timelinePage([question, tool]).entries.map(entry => ({ ...entry, turnId: 'turn' })))
  const transcript = new RowTranscript(options)
  transcript.open(rows(claude.early), log)
  const changing = transcript.update(rows(claude.running), log)
  expect(changing).toMatchObject([{ event: { type: 'tool/call' } }])
  expect(JSON.stringify(changing)).toContain('pwd')
  expect(transcript.update(rows(claude.done), log)).toMatchObject([{ event: { type: 'tool/result' } }, { event: { type: 'step/end' } }])
  const direct = new RowTranscript(options)
  direct.open(rows(claude.early), log)
  expect(direct.update(rows(claude.done), log)?.map(frame => frame.type === 'event' && frame.event.type))
    .toEqual(['tool/call', 'tool/result', 'step/end'])
})

it('keeps an empty failed command output distinct from its exit marker and reads provider error text', () => {
  expect(translateTool(codex.failed, options).result?.text).toBe('\n[exit code: 2]')
  expect(translateTool(claude.failed, options).result?.text).toBe('Tool call failed')
  const error = { content: [{ type: 'text', text: 'missing' }, { type: 'text', text: 'file' }] }
  expect(translateTool({ ...claude.failed, error }, options).result?.text).toBe('missing\nfile')
})

it('presents each file of a Codex patch separately and restores the omitted empty side of Claude edits', () => {
  const { changes, result } = translateTool(codex.patch, options)
  expect(changes?.map(change => change.path)).toEqual(['src/one.ts', 'src/two.ts'])
  expect(result?.meta.diffs).toMatchObject([{ path: 'src/one.ts', oldText: 'old', newText: 'new' }, { path: 'src/two.ts' }])
  expect(translateTool(claude.deletion, options).changes).toEqual([{ path: 'src/one.ts', before: 'remove', after: '' }])
  expect(translateTool(claude.addition, options).changes).toEqual([{ path: 'src/one.ts', before: '', after: 'add' }])
})

it('redraws a settled turn when a late snapshot, a missing reply or a later metric changes its ending', () => {
  const rows = new TimelineFold().foldRows('e', timelinePage([question, reply]).entries.map(entry => ({ ...entry, turnId: 'turn' })))
  const log = new TurnLog()
  const transcript = new RowTranscript(options)
  transcript.open(rows.slice(0, 1), log)
  expect(transcript.update(rows, log)).toBeUndefined()
  log.snapshot({ activeTurn: { turnId: 'turn', startedAt: null } })
  expect(transcript.update(rows.slice(0, 1), log)).toBeUndefined()
  log.snapshot({ activeTurn: null })
  expect(transcript.update(rows.slice(0, 1).map(row => ({ ...row, turnMetrics: [{ label: 'Model', value: 'm' }] })), log)).toBeUndefined()
})

it('closes a preceding run even while the snapshot still says it is active', () => {
  const log = new TurnLog()
  log.snapshot({ activeTurn: { turnId: 'first', startedAt: null } })
  const rows = new TimelineFold().foldRows('e', timelinePage([question, reply, { ...question, clientMessageId: 'second' }]).entries
    .map((entry, index) => ({ ...entry, turnId: index === 2 ? 'second' : 'first' })))
  const transcript = new RowTranscript(options)
  transcript.open(rows.slice(0, 2), log)
  const updates = transcript.update(rows, log)
  const boundaries = updates?.flatMap(frame => frame.type === 'event' && frame.event.type.startsWith('turn/') ? [frame.event.type] : [])
  expect(boundaries).toEqual(['turn/end', 'turn/start', 'turn/end'])
})

it('stops a compaction on an interrupted turn and uses a question label without an answer', () => {
  const events = draw([question, { type: 'compaction', status: 'loading' }]).events
  expect(events.find(event => event.type === 'oa-agent/notice-change')).toMatchObject({ data: { title: words.stopped } })
  const ask = { ...call({ type: 'plain_text', label: 'What next?' }), name: 'AskUserQuestion' }
  expect(translateTool(ask, options)).toMatchObject({ args: { questions: [{ question: 'What next?' }] }, result: { text: '' } })
})

it('redraws a submitted plan when rejection moves it out of the tool group', () => {
  const log = new TurnLog()
  log.prompt('turn')
  const plan = call({ type: 'plan', text: 'proposal' })
  const rows = (tool: ToolCallTimelineItem) => new TimelineFold().foldRows('e',
    timelinePage([question, tool]).entries.map(entry => ({ ...entry, turnId: 'turn' })))
  const transcript = new RowTranscript(options)
  transcript.open(rows({ ...plan, status: 'running', error: null }), log)
  const refused = rows({ ...plan, metadata: { approved: false } })
  expect(transcript.update(refused, log)).toBeUndefined()
  expect(new RowTranscript(options).open(refused, log).events.at(-1)).toMatchObject({ type: 'oa-agent/notice', data: { isPlan: true } })
})

it('uses the file headers, including deleted files with spaces before b, not a separator inside the name', () => {
  const diff = [
    'diff --git a/a b/一.ts b/a b/一.ts', '--- a/a b/一.ts', '+++ b/a b/一.ts', '@@ -1 +1 @@', '-a', '+b',
    'diff --git a/a b/二.ts b/a b/二.ts', '--- a/a b/二.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-a',
  ].join('\n')
  const edit = call({ type: 'edit', filePath: 'a b/一.ts', unifiedDiff: diff })
  expect(translateTool(edit, options).changes?.map(change => change.path)).toEqual(['a b/一.ts', 'a b/二.ts'])
})

it('gives an asynchronous Codex question without a label a localized title', () => {
  const ask = { ...call({ type: 'plain_text', text: 'provider output' }), name: 'request_user_input_async' }
  expect(translateTool(ask, options)).toMatchObject({ name: 'ask_user_question', args: { questions: [{ question: words.question }] } })
})
