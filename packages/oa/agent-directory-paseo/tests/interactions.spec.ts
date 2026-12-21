/** Open requests as the directory shows them, the answers sent back for them, and stopping a turn. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Answer, RequestId } from '@openatelier/agent-contracts/public'
import type { AgentSnapshot } from '../src/client.ts'
import { ProviderFailure } from '../src/failure.ts'
import { ClaudeInteractions, missingIn, nativeResponse, pendingOf, planRejection, questionDismissal, toolDetail } from '../src/interactions.ts'
import { paseoProvider, stoppedTurns } from '../src/sessions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime } from './fake-paseo.ts'

type Request = AgentSnapshot['pendingPermissions'][number]

const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: paseoProvider, instance, id: brandString<NativeId>('agent-1') }
const signal = new AbortController().signal
const requestId = brandString<RequestId>('p1')
const allow: Answer = { kind: 'permission', optionId: 'p1:allow' }
const reject: Answer = { kind: 'permission', optionId: 'p1:reject' }

const request = (patch: Partial<Request> = {}): Request => ({ id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool', ...patch })
const shell = (cwd?: string): Request => request({ detail: { type: 'shell', command: 'rm -rf build', ...(cwd === undefined ? {} : { cwd }) }, metadata: { toolUseId: 'call-1' } })
const question = (questions: unknown): Request => request({ name: 'AskUserQuestion', kind: 'question', input: { questions } })
const options = (pending: ReturnType<typeof pendingOf>) => (pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined)

function failsWith(code: string) {
  return (error: unknown) => error instanceof ProviderFailure && error.code === code
}

test('a command is approved from its whole text, and one of unknown place says so', () => {
  const choices = [{ optionId: 'p1:allow', name: 'Allow once', kind: 'allow_once' }, { optionId: 'p1:reject', name: 'Reject', kind: 'reject_once' }]
  assert.deepEqual(pendingOf(shell()), {
    kind: 'permission', requestId: 'p1', toolCallId: 'call-1', detail: { kind: 'exec', command: 'rm -rf build' },
    directoryUnknown: true, options: choices,
  })
  assert.deepEqual(pendingOf(shell('/work')), {
    kind: 'permission', requestId: 'p1', toolCallId: 'call-1', detail: { kind: 'exec', command: 'rm -rf build', cwd: '/work' }, options: choices,
  })
  for (const cwd of [undefined, '/work']) {
    // A single allow: no remembered decision and no changed input.
    assert.deepEqual(nativeResponse(shell(cwd), allow), { behavior: 'allow' })
    assert.deepEqual(nativeResponse(shell(cwd), reject), { behavior: 'deny' })
  }
})

test('a question may be left unanswered, and nothing else may be', () => {
  const pick = question([{ question: 'Which?', options: [{ label: 'A' }] }])
  assert.deepEqual(nativeResponse(pick, { kind: 'dismiss' }), { behavior: 'deny', message: questionDismissal })
  assert.throws(() => nativeResponse(shell(), { kind: 'dismiss' }), failsWith('invalid'))
})

test('a plan can only be refused, and the refusal tells Claude why', () => {
  const plan = request({ name: 'ExitPlanMode', kind: 'plan', metadata: { planText: '1. do it' } })
  const pending = pendingOf(plan)
  assert.deepEqual(pending.kind === 'permission' && [pending.detail, options(pending)], [{ kind: 'plan', markdown: '1. do it' }, ['reject_once']])
  assert.throws(() => nativeResponse(plan, allow), failsWith('invalid'))
  assert.deepEqual(nativeResponse(plan, reject), { behavior: 'deny', message: planRejection })
  const fromInput = pendingOf(request({ kind: 'plan', input: { plan: 'from input' } }))
  assert.deepEqual(fromInput.kind === 'permission' && fromInput.detail, { kind: 'plan', markdown: 'from input' })
  assert.deepEqual(pendingOf(request({ kind: 'plan' })).kind === 'permission' && options(pendingOf(request({ kind: 'plan' }))), ['reject_once'])
})

test('requests of other kinds, or without the material an approval needs, can only be refused', () => {
  const nameless = { type: 'unknown', input: { a: 1 }, output: null } as const
  for (const partial of [
    request({ kind: 'mode' }), request({ kind: 'other' }), request(), request({ kind: 'question', input: { questions: 'no' } }),
    request({ name: 'mcp__docs__find', detail: nameless }), request({ detail: { ...nameless, input: 'text' } }),
  ]) {
    const pending = pendingOf(partial)
    assert.deepEqual([pending.kind, pending.kind === 'permission' && typeof pending.unclear, options(pending)], ['permission', 'string', ['reject_once']])
  }
  const unnamed = pendingOf(request({ metadata: { toolUseId: 7 } }))
  assert.equal(unnamed.kind === 'permission' && unnamed.toolCallId, 'p1')
})

test('an MCP tool, or one without a view of its own, is approved from its server, name and whole input', () => {
  const input = { query: 'x', deep: { limit: 3 } }
  const detail = { type: 'unknown', input, output: null } as const
  const text = JSON.stringify(input, null, 2)
  for (const [call, expected] of [
    [request({ name: 'mcp__docs__find', mcp: { server: 'docs', tool: 'find' }, detail }), { kind: 'call', server: 'docs', tool: 'find', input: text }],
    [request({ name: 'Skill', detail }), { kind: 'call', tool: 'Skill', input: text }],
    [request({ name: 'Skill', input }), { kind: 'call', tool: 'Skill', input: text }],
  ] as const) {
    const pending = pendingOf(call)
    assert.deepEqual([pending.kind === 'permission' && pending.detail, options(pending)], [expected, ['allow_once', 'reject_once']])
  }
})

test('tool details carry what the user approves, and say what is not known', () => {
  const call = { name: 'Tool' }
  const file = (change: object) => ({ kind: 'files', changes: [{ path: 'a.ts', ...change }] })
  const cases = [
    [{ type: 'shell', command: 'ls', cwd: '/w' }, { kind: 'exec', command: 'ls', cwd: '/w' }, false],
    [{ type: 'shell', command: 'ls' }, { kind: 'exec', command: 'ls' }, false],
    [{ type: 'shell', command: ' ' }, { kind: 'exec', command: ' ' }, true],
    [{ type: 'write', filePath: 'a.ts', content: 'x' }, file({ before: null, after: 'x' }), false],
    [{ type: 'write', filePath: 'a.ts' }, file({ before: null, after: '' }), true],
    [{ type: 'edit', filePath: 'a.ts', oldString: 'a', newString: 'b' }, file({ before: 'a', after: 'b' }), false],
    [{ type: 'edit', filePath: 'a.ts', unifiedDiff: '@@' }, file({ diff: '@@' }), false],
    [{ type: 'edit', filePath: 'a.ts' }, file({ diff: '' }), true],
    [{ type: 'read', filePath: 'a.ts' }, { kind: 'read', path: 'a.ts' }, false],
    [{ type: 'read', filePath: 'a.ts', offset: 5, limit: 9 }, { kind: 'read', path: 'a.ts', fromLine: 5, lineCount: 9 }, false],
    [{ type: 'search', query: 'q' }, { kind: 'search', where: 'contents', query: 'q' }, false],
    [{ type: 'search', query: 'q', toolName: 'web_search' }, { kind: 'search', where: 'web', query: 'q' }, false],
    [{ type: 'fetch', url: 'https://x' }, { kind: 'fetch', url: 'https://x' }, false],
    [{ type: 'fetch', url: 'https://x', prompt: 'why' }, { kind: 'fetch', url: 'https://x', prompt: 'why' }, false],
    [{ type: 'plain_text', text: 't' }, { kind: 'other', description: 't' }, false],
    [{ type: 'plain_text', label: 'l' }, { kind: 'other', description: 'l' }, true],
    [{ type: 'plain_text' }, { kind: 'other', description: '' }, true],
    [{ type: 'sub_agent', subAgentType: 'Explore', description: 'd' }, { kind: 'task', agentName: 'Explore', description: 'd' }, false],
    [{ type: 'sub_agent' }, { kind: 'task', agentName: '', description: '' }, true],
    [{ type: 'worktree_setup', worktreePath: '/w', branchName: 'b', log: '', commands: [] }, { kind: 'other', description: 'Set up /w' }, false],
    [{ type: 'plan', text: 'p' }, { kind: 'plan', markdown: 'p' }, false],
    [{ type: 'unknown', input: undefined, output: null }, { kind: 'call', tool: 'Tool', input: '' }, true],
  ] as const
  for (const [detail, expected, isUnclear] of cases) {
    assert.deepEqual(toolDetail(call, detail as Parameters<typeof toolDetail>[1]), expected)
    assert.equal(missingIn(call, detail as Parameters<typeof toolDetail>[1]) !== undefined, isUnclear, JSON.stringify(detail))
  }
})

const asked = [
  { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] },
  { question: 'Which sizes?', options: [{ label: 'S' }, { label: 'M' }], multiSelect: true },
]

test('questions keep their full text, choices and free-text answer, and answers go back keyed by the question text', () => {
  const pending = pendingOf(question(asked))
  assert.deepEqual(pending, { kind: 'question', requestId: 'p1', questions: [
    { id: 'Which colour?', header: 'Colour', text: 'Which colour?', multiple: false, allowText: true, secret: false, required: true, choices: [
      { id: '0', label: 'Red', description: 'warm' }, { id: '1', label: 'Blue', description: '' },
    ] },
    { id: 'Which sizes?', text: 'Which sizes?', multiple: true, allowText: true, secret: false, required: true, choices: [
      { id: '0', label: 'S', description: '' }, { id: '1', label: 'M', description: '' },
    ] },
  ] })
  const answer: Answer = { kind: 'question', answers: [
    { questionId: 'Which sizes?', choiceIds: ['1', '0'], text: ' XL ' },
    { questionId: 'Which colour?', choiceIds: [], text: 'Green' },
  ] }
  assert.deepEqual(nativeResponse(question(asked), answer), { behavior: 'allow', updatedInput: { answers: { 'Which colour?': 'Green', 'Which sizes?': 'M, S, XL' } } })
  const single: Answer = { kind: 'question', answers: [{ questionId: 'Which colour?', choiceIds: ['1'] }, { questionId: 'Which sizes?', choiceIds: ['0'] }] }
  assert.deepEqual(nativeResponse(question(asked), single), { behavior: 'allow', updatedInput: { answers: { 'Which colour?': 'Blue', 'Which sizes?': 'S' } } })
})

test('an answer that does not fit the questions is refused before it reaches the daemon', () => {
  const answers = (...replies: { questionId: string; choiceIds: string[]; text?: string }[]): Answer => ({ kind: 'question', answers: replies })
  const sizes = { questionId: 'Which sizes?', choiceIds: ['0'] }
  for (const bad of [
    answers({ questionId: 'Which colour?', choiceIds: ['0', '1'] }, sizes),
    answers({ questionId: 'Which colour?', choiceIds: ['0'], text: 'Green' }, sizes),
    answers({ questionId: 'Which colour?', choiceIds: ['7'] }, sizes),
    answers({ questionId: 'Which colour?', choiceIds: ['0'] }, { questionId: 'Which sizes?', choiceIds: ['0', '0'] }),
    answers({ questionId: 'Which colour?', choiceIds: [], text: '  ' }, sizes),
    answers(sizes),
    answers({ questionId: 'Which colour?', choiceIds: ['0'] }, sizes, { questionId: 'Which colour?', choiceIds: ['1'] }),
    answers({ questionId: 'Other?', choiceIds: [] }, sizes),
    allow,
  ]) {
    assert.throws(() => nativeResponse(question(asked), bad), failsWith('invalid'), JSON.stringify(bad))
  }
  assert.throws(() => nativeResponse(shell('/work'), { kind: 'question', answers: [] }), failsWith('invalid'))
  assert.throws(() => nativeResponse(shell('/work'), { kind: 'permission', optionId: 'p2:allow' }), failsWith('invalid'))
})

test('questions that cannot be shown faithfully fall back to a request that can only be refused', () => {
  for (const unclear of [
    [], [null], [{ question: ' ', options: [] }], [{ question: 'Q', options: 'none' }], [{ question: 'Q', options: [{ label: '' }] }],
    [{ question: 'Q', options: [null] }], [{ question: 'Q', options: [] }, { question: 'Q', options: [] }],
  ]) {
    assert.deepEqual(options(pendingOf(question(unclear))), ['reject_once'], JSON.stringify(unclear))
  }
})

function setup() {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot({ pendingPermissions: [shell('/work')] })]
  const reported: unknown[] = []
  const interactions = new ClaudeInteractions(doubles.runtime, instance, 1234, (error) => { reported.push(error) })
  return { ...paseo, ...doubles, reported, interactions }
}

test('an answer waits for the daemon to confirm it, and an answer to a request no longer open is stale', async () => {
  const { interactions, calls } = setup()
  await interactions.respond(native, requestId, allow, signal)
  assert.deepEqual(calls.respondToPermissionAndWait.mock.calls, [['agent-1', 'p1', { behavior: 'allow' }, 1234]])
  await assert.rejects(interactions.respond(native, requestId, reject, signal), failsWith('stale'))
  assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 1)
})

test('two answers to one request are handled in turn: the later one finds it answered', async () => {
  const { interactions, calls } = setup()
  const confirmed = Promise.withResolvers<undefined>()
  const answer = calls.respondToPermissionAndWait.getMockImplementation()!
  calls.respondToPermissionAndWait.mockImplementationOnce(async (...args) => {
    await confirmed.promise
    return answer(...args)
  })
  const first = interactions.respond(native, requestId, allow, signal)
  const second = interactions.respond(native, requestId, reject, signal)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.fetchAgent.mock.calls.length, 1)
  confirmed.resolve(undefined)
  await first
  await assert.rejects(second, failsWith('stale'))
  assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 1)
})

test('an earlier answer that failed does not hold up the next one for the same request', async () => {
  const { interactions, calls } = setup()
  calls.respondToPermissionAndWait.mockRejectedValueOnce(new Error('timeout'))
  const first = interactions.respond(native, requestId, allow, signal)
  const second = interactions.respond(native, requestId, allow, signal)
  await assert.rejects(first, failsWith('unknown-result'))
  await second
  assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 2)
})

test('an unconfirmed answer is reported as unknown and never sent again on its own; the next answer checks afresh', async () => {
  const { interactions, calls } = setup()
  calls.respondToPermissionAndWait.mockRejectedValueOnce(new Error('timeout'))
  await assert.rejects(interactions.respond(native, requestId, allow, signal), failsWith('unknown-result'))
  assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 1)
  await interactions.respond(native, requestId, allow, signal)
  assert.equal(calls.respondToPermissionAndWait.mock.calls.length, 2)
})

test('answers and stops go only to agents of this installation that the daemon still has', async () => {
  const { interactions, state, calls } = setup()
  const other = { ...native, instance: brandString<InstanceId>('installation-2') }
  await assert.rejects(interactions.respond(other, requestId, allow, signal), failsWith('not-found'))
  await assert.rejects(interactions.cancel(other, signal), failsWith('not-found'))
  state.agents = []
  await assert.rejects(interactions.respond(native, requestId, allow, signal), failsWith('not-found'))
  await assert.rejects(interactions.cancel(native, signal), failsWith('not-found'))
  assert.equal(calls.cancelAgent.mock.calls.length + calls.respondToPermissionAndWait.mock.calls.length, 0)
})

test('a stop is sent once; a failure in transit is an unknown outcome, a daemon conflict stays a conflict', async () => {
  const { interactions, calls } = setup()
  await interactions.cancel(native, signal)
  assert.deepEqual(calls.cancelAgent.mock.calls, [['agent-1']])
  calls.cancelAgent.mockRejectedValueOnce(new Error('socket closed'))
  await assert.rejects(interactions.cancel(native, signal), failsWith('unknown-result'))
  calls.cancelAgent.mockRejectedValueOnce(new Error('agent_request_key_conflict'))
  await assert.rejects(interactions.cancel(native, signal), failsWith('conflict'))
})

test('a stop whose connection is lost while the agent is looked up is not sent', async () => {
  const { interactions, calls, leases } = setup()
  const found = Promise.withResolvers<undefined>()
  const fetch = calls.fetchAgent.getMockImplementation()!
  calls.fetchAgent.mockImplementationOnce(async (id: string) => {
    await found.promise
    return fetch(id)
  })
  const stopping = interactions.cancel(native, signal)
  await new Promise(resolve => setImmediate(resolve))
  leases[0]!.lost.abort()
  found.resolve(undefined)
  await assert.rejects(stopping, failsWith('offline'))
  assert.equal(calls.cancelAgent.mock.calls.length, 0)
})

test('a caller who leaves before a stop or an answer goes out gets the cancellation, and nothing is sent', async () => {
  for (const step of ['stop', 'answer'] as const) {
    const { interactions, calls } = setup()
    const found = Promise.withResolvers<undefined>()
    const fetch = calls.fetchAgent.getMockImplementation()!
    calls.fetchAgent.mockImplementationOnce(async (id: string) => {
      await found.promise
      return fetch(id)
    })
    const caller = new AbortController()
    const running = step === 'stop' ? interactions.cancel(native, caller.signal) : interactions.respond(native, requestId, allow, caller.signal)
    await new Promise(resolve => setImmediate(resolve))
    caller.abort()
    found.resolve(undefined)
    await assert.rejects(running, (error: unknown) => error instanceof Error && error.name === 'AbortError', step)
    assert.equal(calls.cancelAgent.mock.calls.length + calls.respondToPermissionAndWait.mock.calls.length, 0, step)
  }
})

test('a call whose own input does more than its detail shows can only be refused, and a forged allow is refused', () => {
  const allowIds = (pending: ReturnType<typeof pendingOf>) => (pending.kind === 'permission' ? pending.options.filter(option => option.kind === 'allow_once').map(option => option.optionId) : [])
  const edit = { type: 'edit', filePath: '/p/a.ts', oldString: 'foo', newString: 'bar' } as const
  const command = { type: 'shell', command: 'npm test' } as const
  // The same material without the widening field stays approvable.
  assert.deepEqual(allowIds(pendingOf(request({ name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'foo', new_string: 'bar' }, detail: edit }))), ['p1:allow'])
  assert.deepEqual(allowIds(pendingOf(request({ input: { command: 'npm test' }, detail: command }))), ['p1:allow'])
  const widened = [
    request({ name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'foo', new_string: 'bar', replace_all: true }, detail: edit }),
    request({ input: { command: 'npm test', run_in_background: true }, detail: command }),
    request({ input: { command: 'npm test', dangerouslyDisableSandbox: true }, detail: command }),
    request({ input: { command: 'npm test && rm -rf .' }, detail: command }),
  ]
  for (const wide of widened) {
    const pending = pendingOf(wide)
    assert.deepEqual([allowIds(pending), pending.kind === 'permission' && typeof pending.unclear], [[], 'string'], wide.name)
    assert.throws(() => nativeResponse(wide, allow), failsWith('invalid'))
  }
})

test('a stop marks the running turn, and stands when the mark cannot be kept', async () => {
  const { interactions, calls, state, reported } = setup()
  const { signal } = new AbortController()
  await interactions.cancel(native, signal)
  assert.equal(calls.setAgentMetadata.mock.calls.length, 0)
  state.agents[0]!.activeTurn = { turnId: 'turn-9', startedAt: null }
  await interactions.cancel(native, signal)
  assert.deepEqual(stoppedTurns(state.agents[0]!), ['turn-9'])
  const lost = new Error('socket closed')
  calls.setAgentMetadata.mockRejectedValueOnce(lost)
  await interactions.cancel(native, signal)
  assert.deepEqual(reported, [lost])
})
