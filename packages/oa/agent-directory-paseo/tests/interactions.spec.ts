/** Open requests as the directory shows them, the answers sent back for them, and stopping a turn. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InstanceId, NativeId, NativeRef } from '@openatelier/agent-contracts/host'
import type { Answer, Question, RequestId } from '@openatelier/agent-contracts/public'
import { CallNotes } from '../src/call-notes.ts'
import type { AgentSnapshot } from '../src/client.ts'
import { AgentLine } from '../src/agent-line.ts'
import { ProviderFailure } from '../src/failure.ts'
import type { PaseoAgent } from '../src/agent.ts'
import { PaseoInteractions, missingIn, nativeResponse, pendingOf as pendingWith, questionDismissal, toolDetail } from '../src/interactions.ts'
import { stoppedTurns } from '../src/sessions.ts'
import { agentSnapshot, fakePaseo, fakeRuntime, scripted, scriptedKey } from './fake-paseo.ts'

type Request = AgentSnapshot['pendingPermissions'][number]

const instance = brandString<InstanceId>('installation-1')
const native: NativeRef = { provider: scriptedKey, instance, id: brandString<NativeId>('agent-1') }
const signal = new AbortController().signal
const requestId = brandString<RequestId>('p1')
const allow: Answer = { kind: 'permission', optionId: 'accept' }
const reject: Answer = { kind: 'permission', optionId: 'reject' }

const request = (patch: Partial<Request> = {}): Request => ({ id: 'p1', provider: scripted.provider, name: 'Bash', kind: 'tool', ...patch })
const shell = (cwd?: string): Request => request({ detail: { type: 'shell', command: 'rm -rf build', ...(cwd === undefined ? {} : { cwd }) }, metadata: { toolUseId: 'call-1' } })
const question = (questions: readonly Question[]): Request => request({ name: 'AskUserQuestion', kind: 'question', input: { questions } })
/** Those the scripted agent offers to go on in. */
const modes = [{ id: 'default', label: 'Default' }, { id: 'fast', label: 'Fast' }]
const pendingOf = (agent: PaseoAgent, asked: Request) => pendingWith(agent, asked, modes)
const options = (pending: ReturnType<typeof pendingOf>) => (pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined)

function failsWith(code: string) {
  return (error: unknown) => error instanceof ProviderFailure && error.code === code
}

test('a command is approved from its whole text, and one of unknown place says so', () => {
  const choices = [{ optionId: 'reject', name: 'Reject', kind: 'reject_once' }, { optionId: 'accept', name: 'Accept', kind: 'allow_once' }]
  assert.deepEqual(pendingOf(scripted, shell()), {
    kind: 'permission', requestId: 'p1', toolCallId: 'call-1', detail: { kind: 'exec', command: 'rm -rf build' },
    directoryUnknown: true, options: choices,
  })
  assert.deepEqual(pendingOf(scripted, shell('/work')), {
    kind: 'permission', requestId: 'p1', toolCallId: 'call-1', detail: { kind: 'exec', command: 'rm -rf build', cwd: '/work' }, options: choices,
  })
  for (const cwd of [undefined, '/work']) {
    // A single allow: no remembered decision and no changed input.
    assert.deepEqual(nativeResponse(scripted, shell(cwd), modes, allow).response, { behavior: 'allow', selectedActionId: 'accept' })
    assert.deepEqual(nativeResponse(scripted, shell(cwd), modes, reject).response, { behavior: 'deny', selectedActionId: 'reject', message: 'Denied by user' })
  }
})

test('a request says why the agent asks, and that the call would leave its sandbox', () => {
  const asked = pendingOf(scripted, { ...shell('/work'), input: { widening: { outsideSandbox: true } }, description: 'needs the network' })
  assert.deepEqual(asked.kind === 'permission' && [asked.reason, asked.outsideSandbox], ['needs the network', true])
  const plain = pendingOf(scripted, { ...shell('/work'), description: ' ' })
  assert.ok(!('reason' in plain) && !('outsideSandbox' in plain))
})

test('a question may be left unanswered, and nothing else may be', () => {
  const pick = question(asked)
  assert.deepEqual(nativeResponse(scripted, pick, modes, { kind: 'dismiss' }).response, { behavior: 'deny', message: questionDismissal })
  assert.throws(() => nativeResponse(scripted, shell(), modes, { kind: 'dismiss' }), failsWith('invalid'))
})

test('only the current plan actions can be sent, with their original ids and no mode overrides', () => {
  const actions = [
    { id: 'reject', label: 'Reject', behavior: 'deny' },
    { id: 'implement', label: 'Implement', behavior: 'allow' },
    { id: 'implement_resume', label: 'Implement with Auto', behavior: 'allow' },
  ] as const
  const plan = request({ kind: 'plan', metadata: { planText: '1. do it' }, actions: [...actions] })
  const pending = pendingOf(scripted, plan)
  assert.ok(pending.kind === 'permission')
  assert.deepEqual(pending.detail, { kind: 'plan', markdown: '1. do it' })
  assert.deepEqual(pending.options.map(item => item.optionId), actions.map(action => action.id))
  const answer = { kind: 'permission', optionId: 'implement_resume' } as const
  assert.deepEqual(nativeResponse(scripted, plan, modes, answer), { response: { behavior: 'allow', selectedActionId: 'implement_resume' } })
  assert.throws(() => nativeResponse(scripted, { ...plan, actions: actions.slice(0, 2) }, modes, answer), failsWith('invalid'))
  for (const optionId of ['p1:always:session', 'p1:mode:fast', 'accept']) {
    assert.throws(() => nativeResponse(scripted, plan, modes, { kind: 'permission', optionId }), failsWith('invalid'))
  }
})
const warned = (pending: ReturnType<typeof pendingOf>) => (pending.kind === 'permission' ? [pending.unshown, pending.refusalOnly, options(pending)] : undefined)

test('a request that is not shown whole says what is missing, and can be approved once', () => {
  const once = ['reject_once', 'allow_once']
  const input = {}
  for (const [partial, unshown] of [
    [request({ kind: 'mode', input }), [{ kind: 'request', name: 'mode' }]],
    [request({ kind: 'other' }), [{ kind: 'request', name: 'other' }, { kind: 'input' }]],
    [request(), [{ kind: 'input' }]],
    [request({ detail: { type: 'unknown', input: 'text', output: null } }), [{ kind: 'input' }]],
    [request({ input: { hidden: [{ kind: 'server' }] }, detail: { type: 'shell', command: ' ' } }), [{ kind: 'server' }, { kind: 'command' }]],
    [request({ detail: { type: 'edit', filePath: 'a.ts' } }), [{ kind: 'changes' }]],
    [request({ detail: { type: 'write', filePath: 'a.ts' } }), [{ kind: 'content' }]],
  ] as const) {
    assert.deepEqual(warned(pendingOf(scripted, partial)), [unshown, undefined, once])
    assert.deepEqual(nativeResponse(scripted, partial, modes, allow).response, { behavior: 'allow', selectedActionId: 'accept' })
  }
  // A plan without explicit actions uses the daemon fallback.
  const plan = pendingOf(scripted, request({ kind: 'plan' }))
  assert.deepEqual(plan.kind === 'permission' && [plan.unshown, plan.options.map(({ optionId }) => optionId)], [
    [{ kind: 'plan' }], ['reject', 'accept'],
  ])
})

test('a lasting approval that holds for any arguments is offered also where they alone are not shown', () => {
  const actions = [
    { id: 'deny', label: 'Deny', behavior: 'deny' },
    { id: 'mcp_persist_session', label: 'Session', behavior: 'allow' },
    { id: 'allow_once', label: 'Once', behavior: 'allow' },
  ] as const
  const call = request({ actions: [...actions], detail: { type: 'unknown', input: 'text', output: null } })
  assert.deepEqual(warned(pendingOf(scripted, call)), [[{ kind: 'input' }], undefined, ['reject_once', 'allow_always', 'allow_once']])
  const always: Answer = { kind: 'permission', optionId: 'mcp_persist_session' }
  assert.deepEqual(nativeResponse(scripted, call, modes, always), { response: { behavior: 'allow', selectedActionId: 'mcp_persist_session' } })
  for (const more of [{ hidden: [{ kind: 'server' }] }, { widening: { outsideSandbox: true } }]) {
    const warnedOf = { ...call, input: { ...call.input, ...more } }
    assert.deepEqual(options(pendingOf(scripted, warnedOf)), ['reject_once', 'allow_once'], JSON.stringify(more))
    assert.throws(() => nativeResponse(scripted, warnedOf, modes, always), failsWith('invalid'))
  }
})

test('a command shown other than it runs, and questions that cannot be shown as asked, can only be refused, with the reason', () => {
  // The agent's own word is shown, also when the daemon writes the same command another way.
  for (const command of ['rm -r x', ' rm -r x ', 'sh rm -r x']) {
    const same = pendingOf(scripted, request({ input: { command: 'rm -r x' }, detail: { type: 'shell', command } }))
    assert.deepEqual([same.kind === 'permission' && same.detail, warned(same)], [{ kind: 'exec', command: 'rm -r x' }, [undefined, undefined, ['reject_once', 'allow_once']]])
  }
  const other = request({ input: { command: 'rm -r x' }, detail: { type: 'shell', command: 'ls' } })
  const refused = pendingOf(scripted, other)
  assert.deepEqual(warned(refused), [undefined, 'command-differs', ['reject_once']])
  assert.deepEqual(refused.kind === 'permission' && [refused.detail, refused.actualCommand], [{ kind: 'exec', command: 'ls' }, 'rm -r x'])
  assert.throws(() => nativeResponse(scripted, other, modes, allow), failsWith('invalid'))
  assert.deepEqual(warned(pendingOf(scripted, request({ kind: 'question', input: {} }))), [undefined, 'questions-unreadable', ['reject_once']])
})

test('characters that cannot be seen are written out wherever the request has them, and it is approved once', () => {
  const [flip, gap] = ['\u202E', '\u200B']
  const lasting = [{ scope: 'session', rule: 'Bash', updatedPermissions: [] }]
  const command = `echo ${flip}gnp.sh${gap}`
  const pending = pendingOf(scripted, request({ description: `for${gap}you`, input: { command, lasting }, detail: { type: 'shell', command } }))
  assert.deepEqual(pending.kind === 'permission' && [pending.detail, pending.reason], [{ kind: 'exec', command: 'echo ⟨U+202E⟩gnp.sh⟨U+200B⟩' }, 'for⟨U+200B⟩you'])
  assert.deepEqual(warned(pending), [[{ kind: 'characters' }], undefined, ['reject_once', 'allow_once']])
  const edit = pendingOf(scripted, request({ detail: { type: 'edit', filePath: `/a${gap}.ts`, oldString: 'a', newString: `b${flip}` } }))
  assert.deepEqual(edit.kind === 'permission' && edit.detail, { kind: 'files', changes: [{ path: '/a⟨U+200B⟩.ts', before: 'a', after: 'b⟨U+202E⟩' }] })
  const setting = { kind: 'setting', name: `x${gap}`, value: '1' }
  assert.deepEqual(warned(pendingOf(scripted, request({ input: { hidden: [setting] }, detail: { type: 'shell', command: 'ls' } })))?.[0], [
    { kind: 'characters' }, { ...setting, name: 'x⟨U+200B⟩' },
  ])
})

test('a blank that only looks like a space is written out in commands, paths and addresses, and left alone in other text', () => {
  const [blank, code] = ['\u00A0', '⟨U+00A0⟩']
  const shown = (detail: NonNullable<Request['detail']>, input: NonNullable<Request['input']> = {}) => {
    const pending = pendingOf(scripted, request({ detail, input }))
    return pending.kind === 'permission' && [pending.detail, pending.unshown]
  }
  const named = [{ kind: 'characters' }]
  assert.deepEqual(shown({ type: 'shell', command: `rm a${blank}b`, cwd: `/x${blank}y` }), [{ kind: 'exec', command: `rm a${code}b`, cwd: `/x${code}y` }, named])
  assert.deepEqual(shown({ type: 'read', filePath: `/x${blank}y` }), [{ kind: 'read', path: `/x${code}y` }, named])
  assert.deepEqual(shown({ type: 'fetch', url: `https://a.example/${blank}` }), [{ kind: 'fetch', url: `https://a.example/${code}` }, named])
  assert.deepEqual(shown({ type: 'search', query: 'a', toolName: 'grep' }, { scope: { path: `/x${blank}y` } }), [
    { kind: 'search', where: 'contents', query: 'a', path: `/x${code}y` }, named,
  ])
  const change = { path: '/a.ts', before: `Quoi${blank}?`, after: `Oui${blank}!` }
  assert.deepEqual(shown({ type: 'edit', filePath: change.path, oldString: change.before, newString: change.after }), [{ kind: 'files', changes: [change] }, undefined])
  assert.deepEqual(shown({ type: 'write', filePath: `/x${blank}y`, content: '' }), [{ kind: 'files', changes: [{ path: `/x${code}y`, before: null, after: '' }] }, named])
})

test('a request without a call of its own is named by its own id', () => {
  const unnamed = pendingOf(scripted, request({ metadata: { toolUseId: 7 } }))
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
    const pending = pendingOf(scripted, call)
    assert.deepEqual([pending.kind === 'permission' && pending.detail, options(pending)], [expected, ['reject_once', 'allow_once']])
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
    [{ type: 'edit', filePath: 'a.ts', newString: 'x' }, file({ before: null, after: 'x' }), false],
    [{ type: 'edit', filePath: 'a.ts', newString: '', unifiedDiff: '' }, file({ before: null, after: '' }), false],
    [{ type: 'edit', filePath: 'a.ts', newString: 'x', unifiedDiff: '@@' }, file({ diff: '@@' }), false],
    [{ type: 'edit', filePath: 'a.ts', oldString: 'a' }, file({ diff: '' }), true],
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
    assert.deepEqual(toolDetail(call, detail as Parameters<typeof toolDetail>[1], { directory: 'cwd' in detail ? detail.cwd : undefined }), expected)
    assert.equal(missingIn(detail as Parameters<typeof toolDetail>[1]) !== undefined, isUnclear, JSON.stringify(detail))
  }
})

const choices = (...labels: string[]) => labels.map((label, index) => ({ id: String(index), label, description: '' }))
const asked: Question[] = [
  { id: 'Which colour?', text: 'Which colour?', choices: choices('Red', 'Blue'), multiple: false, allowText: true, secret: false },
  { id: 'Which sizes?', text: 'Which sizes?', choices: choices('S', 'M'), multiple: true, allowText: true, secret: false },
]

test('answers reach the agent by question, as the labels chosen in the order asked and then the text', () => {
  assert.deepEqual(pendingOf(scripted, question(asked)), { kind: 'question', requestId: 'p1', questions: asked })
  const answer: Answer = { kind: 'question', answers: [
    { questionId: 'Which sizes?', choiceIds: ['1', '0'], text: ' XL ' },
    { questionId: 'Which colour?', choiceIds: [], text: 'Green' },
  ] }
  assert.deepEqual(nativeResponse(scripted, question(asked), modes, answer).response, {
    behavior: 'allow', updatedInput: { picked: [['Which colour?', 'Green'], ['Which sizes?', 'M', 'S', 'XL']] },
  })
  // One the user skipped is left out.
  const one: Answer = { kind: 'question', answers: [{ questionId: 'Which sizes?', choiceIds: ['0'] }] }
  assert.deepEqual(nativeResponse(scripted, question(asked), modes, one).response, { behavior: 'allow', updatedInput: { picked: [['Which sizes?', 'S']] } })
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
    answers(),
    answers({ questionId: 'Which colour?', choiceIds: ['0'] }, sizes, { questionId: 'Which colour?', choiceIds: ['1'] }),
    answers({ questionId: 'Other?', choiceIds: [] }, sizes),
    allow,
  ]) {
    assert.throws(() => nativeResponse(scripted, question(asked), modes, bad), failsWith('invalid'), JSON.stringify(bad))
  }
  assert.throws(() => nativeResponse(scripted, shell('/work'), modes, { kind: 'question', answers: [] }), failsWith('invalid'))
  assert.throws(() => nativeResponse(scripted, shell('/work'), modes, { kind: 'permission', optionId: 'p2:allow' }), failsWith('invalid'))
})

function setup(agent = scripted) {
  const paseo = fakePaseo()
  const doubles = fakeRuntime(paseo.client)
  paseo.state.agents = [agentSnapshot({ pendingPermissions: [shell('/work')] })]
  const reported: unknown[] = []
  const notes = new CallNotes(agent)
  const interactions = new PaseoInteractions(doubles.runtime, instance, agent, {
    answerTimeoutMs: 1234, notes, options: { line: new AgentLine() },
    report: (error) => { reported.push(error) },
  })
  return { ...paseo, ...doubles, reported, interactions, notes }
}

test('a refused plan sends only the original dismissal and no follow-up message', async () => {
  const { state, calls, interactions } = setup()
  const actions = [{ id: 'dismiss', label: 'Dismiss', behavior: 'deny' as const }]
  state.agents = [agentSnapshot({ pendingPermissions: [request({ kind: 'plan', actions })] })]
  await interactions.respond(native, requestId, { kind: 'permission', optionId: 'dismiss' }, signal)
  assert.deepEqual(calls.respondToPermissionAndWait.mock.calls, [
    ['agent-1', 'p1', { behavior: 'deny', selectedActionId: 'dismiss', message: 'Denied by user' }, 1234],
  ])
  assert.equal(calls.sendAgentMessage.mock.calls.length, 0)
  assert.equal(calls.setAgentMode.mock.calls.length, 0)
})
test('an answer waits for the daemon to confirm it, and an answer to a request no longer open is stale', async () => {
  const { interactions, calls } = setup()
  await interactions.respond(native, requestId, allow, signal)
  assert.deepEqual(calls.respondToPermissionAndWait.mock.calls, [['agent-1', 'p1', { behavior: 'allow', selectedActionId: 'accept' }, 1234]])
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

test('a refused call is remembered at once and across restarts, an approved one is not, and a lost mark changes no answer', async () => {
  const { interactions, calls, state, reported, notes } = setup()
  const { signal } = new AbortController()
  calls.respondToPermissionAndWait.mockImplementationOnce(async () => {
    // The daemon announces the refusal before it answers.
    assert.deepEqual([...notes.of('agent-1', null)], [['call-1', { refused: true }]])
    return {}
  })
  await interactions.respond(native, requestId, reject, signal)
  assert.deepEqual([...new CallNotes(scripted).of('agent-1', state.agents[0]!)], [['call-1', { refused: true }]])
  const approved = setup()
  await approved.interactions.respond(native, requestId, allow, signal)
  assert.deepEqual([approved.notes.of('agent-1', approved.state.agents[0]!).size, approved.calls.setAgentMetadata.mock.calls.length], [0, 0])
  const lost = new Error('socket closed')
  state.agents = [agentSnapshot({ pendingPermissions: [shell()] })]
  calls.setAgentMetadata.mockRejectedValueOnce(lost)
  await interactions.respond(native, requestId, reject, signal)
  assert.deepEqual(reported, [lost])
})

test('where a search looks is shown for approval and kept with the call, and a directory that is not the agent\'s word is not shown', async () => {
  const scope = { path: '/etc', glob: '*.conf' }
  const search = request({ name: 'Grep', input: { scope }, detail: { type: 'search', query: 'token', toolName: 'grep' }, metadata: { toolUseId: 'call-2' } })
  const pending = pendingOf(scripted, search)
  assert.deepEqual(pending.kind === 'permission' && [pending.detail, options(pending)], [
    { kind: 'search', where: 'contents', query: 'token', ...scope }, ['reject_once', 'allow_once'],
  ])
  const { interactions, state } = setup()
  state.agents = [agentSnapshot({ pendingPermissions: [search] })]
  await interactions.respond(native, requestId, allow, new AbortController().signal)
  assert.deepEqual([...new CallNotes(scripted).of('agent-1', state.agents[0]!)], [['call-2', { scope }]])
  // A note is read back by its shape: another writer of the metadata cannot put anything else in a row.
  state.agents[0]!.metadata = { 'oa.call.a': 'x', 'oa.call.b': { refused: 1, scope: { path: 5 } }, 'oa.sessionId': 's' }
  assert.deepEqual([...new CallNotes(scripted).of('agent-1', state.agents[0]!)], [['a', {}], ['b', {}]])
  const doubted = pendingOf({ ...scripted, commandDirectoryIn: () => undefined }, shell('/work'))
  assert.deepEqual(doubted.kind === 'permission' && [doubted.detail, doubted.directoryUnknown], [{ kind: 'exec', command: 'rm -rf build' }, true])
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

test('a Session is renamed, put away, brought back and marked read by the daemon, and a lost answer is an unknown outcome', async () => {
  const { interactions, calls } = setup()
  const { signal } = new AbortController()
  for (const change of [{ kind: 'rename', title: 'New' }, { kind: 'archive' }, { kind: 'unarchive' }, { kind: 'mark-read' }] as const) {
    await interactions.mutate(native, change, signal)
  }
  const sent = [calls.updateAgent, calls.archiveAgent, calls.unarchiveAgent, calls.clearAgentAttention].map(call => call.mock.calls)
  assert.deepEqual(sent, [[['agent-1', { name: 'New' }]], [['agent-1']], [['agent-1']], [['agent-1']]])
  calls.archiveAgent.mockRejectedValueOnce(new Error('socket closed'))
  await assert.rejects(interactions.mutate(native, { kind: 'archive' }, signal), failsWith('unknown-result'))
  // As paseo 0.22.4 client/daemon-client-core DaemonRpcError, whose class is not exported.
  const words = "EACCES: permission denied, open '/data/agent-1.json'"
  const said = Object.assign(new Error('for the log'), { name: 'DaemonRpcError', userMessage: `Request failed: ${words}` })
  calls.archiveAgent.mockRejectedValueOnce(said)
  await assert.rejects(interactions.mutate(native, { kind: 'archive' }, signal), { code: 'unknown-result', reason: words })
  const other = { ...native, instance: brandString<InstanceId>('installation-2') }
  await assert.rejects(interactions.mutate(other, { kind: 'archive' }, signal), failsWith('not-found'))
})
