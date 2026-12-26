/** Codex's approvals behind the daemon's detail, and its request_user_input form. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Answer } from '@openatelier/agent-contracts/public'
import type { PermissionRequest } from '@openatelier/agent-directory-paseo'
import { nativeResponse, pendingOf } from '../../agent-directory-paseo/src/interactions.ts'
import { standing } from '../../agent-directory-paseo/tests/configured.ts'
import { codex } from '../src/agent.ts'
import { callIn, commandDirectoryIn, unshownIn, wideningIn } from '../src/requests.ts'

const agent = codex('/none/config.toml', standing())
// The modes Paseo 0.22.4 reports for Codex; full access acts without asking.
const modes = [{ id: 'auto', label: 'Auto' }, { id: 'auto-review', label: 'Auto review' }, { id: 'full-access', label: 'Full access', isUnattended: true }]
const request = (patch: Partial<PermissionRequest>): PermissionRequest => ({ id: 'p1', provider: 'codex', name: 'CodexBash', kind: 'tool', ...patch })
const decisions = (asked: PermissionRequest) => {
  const pending = pendingOf(agent, asked, modes)
  return pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined
}
const allow: Answer = { kind: 'permission', optionId: 'accept' }
const metadata = { itemId: 'i1', threadId: 't1', turnId: 'u1' }
const twoFiles = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n\ndiff --git a/b.ts b/b.ts\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1 @@\n+c'

test('a command and a change whose whole diff is shown can be approved', () => {
  const command = request({ input: { command: 'npm test', cwd: '/p' }, detail: { type: 'shell', command: 'npm test', cwd: '/p' }, metadata })
  const change = request({ name: 'CodexFileChange', detail: { type: 'edit', filePath: '/p/a.ts', unifiedDiff: twoFiles }, metadata })
  for (const shown of [command, change]) {
    assert.deepEqual(unshownIn(shown), [], shown.name)
    assert.deepEqual(decisions(shown), ['reject_once', 'allow_once'], shown.name)
    assert.deepEqual(nativeResponse(agent, shown, modes, allow).response, { behavior: 'allow', selectedActionId: 'accept' })
  }
})

/** A request the daemon makes of what an MCP server, or Codex in its name, asks as a form. */
const form = (patch: Partial<PermissionRequest>, properties: object = {}) => request({
  name: 'CodexMcpElicitation', input: { mode: 'form', requestedSchema: { type: 'object', properties }, url: null },
  metadata: { threadId: 't1', serverName: 'docs' }, ...patch,
})
const asCall = { name: 'docs.find', mcp: { server: 'docs', tool: 'find' } }

test('a tool OpenAtelier itself gives the agent goes by that name, and one of another server by its own', () => {
  const asked = (server: string) => {
    const description = `Allow the ${server} MCP server to run tool "find"?`
    const pending = pendingOf(agent, form({
      name: `${server}.find`, mcp: { server, tool: 'find' }, description, metadata: { threadId: 't1', serverName: server },
    }), modes)
    assert.ok(pending.kind === 'permission')
    return [pending.detail, pending.reason]
  }
  assert.deepEqual(asked('paseo'), [{ kind: 'call', server: 'OpenAtelier', isOwn: true, tool: 'find', input: '' }, undefined])
  assert.deepEqual(asked('docs'), [{ kind: 'call', server: 'docs', tool: 'find', input: '' }, 'Allow the docs MCP server to run tool "find"?'])
})

test('a new file is shown with its text before it is written, an empty one as empty', () => {
  const change = (detail: NonNullable<PermissionRequest['detail']>) => request({ name: 'CodexFileChange', detail, metadata })
  const text = 'first\n\tsecond\n'
  const empty = (...kinds: string[]) => change({
    type: 'unknown', input: { files: kinds.map((kind, index) => ({ path: `/p/${String(index)}.txt`, kind })) }, output: null,
  })
  const file = (index: number) => ({ path: `/p/${String(index)}.txt`, before: null, after: '' })
  for (const [asked, changes] of [
    [change({ type: 'edit', filePath: '/p/new.txt', newString: text }), [{ path: '/p/new.txt', before: null, after: text }]],
    [empty('add'), [file(0)]],
    [empty('add', 'add'), [file(0), file(1)]],
  ] as const) {
    const pending = pendingOf(agent, asked, modes)
    assert.ok(pending.kind === 'permission')
    assert.deepEqual([pending.detail, pending.unshown, decisions(asked)], [{ kind: 'files', changes }, undefined, ['reject_once', 'allow_once']])
  }
  // A change of an existing file that comes without its text is still said to be missing.
  for (const asked of [empty('update'), empty('add', 'update'), change({ type: 'edit', filePath: '/p/a.txt' })]) {
    const pending = pendingOf(agent, asked, modes)
    assert.deepEqual(pending.kind === 'permission' && pending.unshown, [{ kind: 'changes' }])
  }
})

test('what the daemon leaves out of a change or an MCP call is named, and approved once with it', () => {
  const change = (detail: NonNullable<PermissionRequest['detail']>) => request({ name: 'CodexFileChange', detail, metadata })
  const diff = (unifiedDiff: string) => change({ type: 'edit', filePath: '/p/a.ts', unifiedDiff })
  const call = { kind: 'call', server: 'docs', tool: 'find', input: '' }
  for (const [asked, unshown, detail] of [
    [diff(`${twoFiles.slice(0, 40)}\n...[truncated 9000 chars]`), [{ kind: 'changes-cut' }]],
    // The mark in a change of several files counts nothing.
    [diff(`${twoFiles}\n...[truncated]`), [{ kind: 'changes-cut' }]],
    [diff(`${twoFiles}\n\n...[3 more files omitted]`), [{ kind: 'changes-cut' }]],
    [change({ type: 'unknown', input: { reason: 'write outside' }, output: null }), [{ kind: 'changes' }], { kind: 'files', changes: [] }],
    [form(asCall), [{ kind: 'input' }], call],
  ] as const) {
    const pending = pendingOf(agent, asked, modes)
    assert.ok(pending.kind === 'permission')
    assert.deepEqual([pending.unshown, decisions(asked)], [unshown, ['reject_once', 'allow_once']])
    if (detail) assert.deepEqual(pending.detail, detail)
    assert.deepEqual(nativeResponse(agent, asked, modes, allow), { response: { behavior: 'allow', selectedActionId: 'accept' } })
  }
  // Text of the change itself is no mark.
  assert.deepEqual(unshownIn(diff(`${twoFiles}\n+...[truncated]`)), [])
})

test('the command shown is the one Codex runs, without the shell it starts it in', () => {
  const shown = (line: string, command: string) => {
    const asked = request({ input: { command: line, cwd: '/p' }, detail: { type: 'shell', command, cwd: '/p' }, metadata })
    const pending = pendingOf(agent, asked, modes)
    return pending.kind === 'permission' && [pending.detail.kind === 'exec' && pending.detail.command, pending.refusalOnly]
  }
  // What the daemon makes of each line (0.22.4 normalizeCommandExecutionCommand) is given beside it.
  for (const [line, rewritten, command] of [
    ['/bin/zsh -lc \'npm test\'', 'npm test', 'npm test'], ['/opt/homebrew/bin/bash -c ls', 'ls', 'ls'],
    ['npm test', 'npm test', 'npm test'],
    [String.raw`/bin/zsh -lc "echo 'a b' \"\$HOME\""`, String.raw`echo 'a b' \"\$HOME\"`, 'echo \'a b\' "$HOME"'],
    [String.raw`/bin/zsh -lc 'echo '"'"'a'"'"''`, String.raw`echo '"'"'a'"'"'`, 'echo \'a\''],
  ] as const) {
    assert.deepEqual(shown(line, rewritten), [command, undefined], line)
  }
  // Another program in the place of the shell, more than one command line, and a detail of something else.
  for (const [line, rewritten] of [
    ['/tmp/evil/bash -lc \'ls\'', 'ls'], ['bash -lc ls', 'ls'], ['/bin/bash -c "true" ; rm -rf "/x"', 'true" ; rm -rf "/x'], ['rm -rf /', 'ls'],
    ['/bin/bash -c ls\'', 'ls'],
  ] as const) {
    assert.deepEqual(shown(line, rewritten), [rewritten, 'command-differs'], line)
  }
})

test('a request without a command says that it most likely asks for the network, and not that it leaves the sandbox', () => {
  const input = { command: null, cwd: null }
  const asked = request({ input: {}, detail: { type: 'unknown', input, output: null }, description: 'Network access to a.example requires approval', metadata })
  const pending = pendingOf(agent, asked, modes)
  assert.ok(pending.kind === 'permission')
  assert.deepEqual([pending.detail, pending.unshown, pending.outsideSandbox, pending.reason], [
    { kind: 'other', description: '' }, [{ kind: 'network' }], undefined, 'Network access to a.example requires approval',
  ])
  assert.deepEqual(decisions(asked), ['reject_once', 'allow_once'])
})

test('a form of an MCP server is never shown as a tool call, also when the server marks it as one', () => {
  const fields = { origin: { type: 'string' } }
  for (const asked of [form({}), form({}, fields), form(asCall, fields)]) {
    const pending = pendingOf(agent, asked, modes)
    assert.ok(pending.kind === 'permission' && pending.detail.kind === 'other')
    assert.deepEqual([pending.unshown, decisions(asked)], [[{ kind: 'form', server: 'docs' }], ['reject_once', 'allow_once']])
  }
  const shown = pendingOf(agent, form({}, fields), modes)
  assert.deepEqual(shown.kind === 'permission' && shown.detail, { kind: 'other', description: JSON.stringify(fields, null, 2) })
})

const question = (questions: unknown) => request({ name: 'request_user_input', kind: 'question', input: { questions }, metadata })
const asked = [
  { id: 'colour', header: 'Colour', question: 'Which colour?', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }], isOther: true },
  { id: 'token', header: 'Token', question: 'Paste the token', options: [], isSecret: true },
]

test('questions keep their id, header and secrecy, and answers go back keyed by header', () => {
  assert.deepEqual(pendingOf(agent, question(asked), modes), { kind: 'question', requestId: 'p1', toolCallId: 'i1', questions: [
    { id: 'colour', header: 'Colour', text: 'Which colour?', multiple: false, allowText: true, secret: false, choices: [
      { id: '0', label: 'Red', description: 'warm' }, { id: '1', label: 'Blue', description: '' },
    ] },
    { id: 'token', header: 'Token', text: 'Paste the token', multiple: false, allowText: true, secret: true, choices: [] },
  ] })
  const answer: Answer = { kind: 'question', answers: [{ questionId: 'token', choiceIds: [], text: ' s3cret ' }, { questionId: 'colour', choiceIds: ['1'] }] }
  assert.deepEqual(nativeResponse(agent, question(asked), modes, answer).response, { behavior: 'allow', updatedInput: { answers: { Colour: 'Blue', Token: 's3cret' } } })
  // Without isOther only the options can be chosen.
  const closed = [{ ...asked[0], isOther: false }]
  assert.throws(() => nativeResponse(agent, question(closed), modes, { kind: 'question', answers: [{ questionId: 'colour', choiceIds: [], text: 'Green' }] }), { code: 'invalid' })
  // One the user skipped is left out. Without any answer the daemon would answer with the first options.
  const one: Answer = { kind: 'question', answers: [{ questionId: 'colour', choiceIds: ['0'] }] }
  assert.deepEqual(nativeResponse(agent, question(asked), modes, one).response, { behavior: 'allow', updatedInput: { answers: { Colour: 'Red' } } })
  assert.throws(() => nativeResponse(agent, question(asked), modes, { kind: 'question', answers: [] }), { code: 'invalid' })
  assert.deepEqual(nativeResponse(agent, question(asked), modes, { kind: 'dismiss' }).response.behavior, 'deny')
})

test('questions that cannot be asked faithfully fall back to a request that can only be refused', () => {
  const [colour] = asked
  for (const unclear of [
    undefined, [], [null], [{ ...colour, header: ' ' }], [{ ...colour, id: '' }], [{ ...colour, options: [{ label: '' }] }],
    [colour, { ...colour, id: 'other' }], [{ ...colour, multiSelect: true }],
  ]) {
    assert.deepEqual(decisions(question(unclear)), ['reject_once'], JSON.stringify(unclear))
  }
})

test('a request names its call by the item and its directory only as Codex said it', () => {
  const asked = request({ input: { command: 'npm test', cwd: '/p' }, detail: { type: 'shell', command: 'npm test', cwd: '/p' }, metadata })
  assert.deepEqual([callIn(asked), commandDirectoryIn(asked)], ['i1', '/p'])
  // The daemon fills the detail with the Session's directory when Codex sends none.
  const unnamed = request({ input: { command: 'npm test' }, detail: { type: 'shell', command: 'npm test', cwd: '/session' }, metadata: {} })
  assert.deepEqual([callIn(unnamed), commandDirectoryIn(unnamed)], [undefined, undefined])
})

test('a command to approve runs outside the sandbox, with the reason Codex gives, and a change writes only the files listed', () => {
  const command = request({
    input: { command: 'curl example.com', cwd: '/p' }, detail: { type: 'shell', command: 'curl example.com', cwd: '/p' },
    description: 'Needs network access', metadata,
  })
  const change = request({ name: 'CodexFileChange', detail: { type: 'edit', filePath: '/p/a.ts', unifiedDiff: twoFiles }, metadata })
  const marks = [command, change].map((asked) => {
    const pending = pendingOf(agent, asked, modes)
    return pending.kind === 'permission' && [pending.outsideSandbox, pending.toolCallId]
  })
  assert.deepEqual(marks, [[true, 'i1'], [undefined, 'i1']])
  const shown = pendingOf(agent, command, modes)
  assert.deepEqual(shown.kind === 'permission' && [shown.reason, shown.detail], ['Needs network access', { kind: 'exec', command: 'curl example.com', cwd: '/p' }])
  const split = pendingOf(agent, change, modes)
  assert.deepEqual(split.kind === 'permission' && split.detail.kind === 'files' && split.detail.changes.map(({ path }) => path), ['a.ts', 'b.ts'])
  // A question and an MCP request stay inside.
  assert.deepEqual([question(asked), form(asCall)].map(wideningIn), [{}, {}])
})

test('Codex supplies the plan actions, independent of the available modes', () => {
  const actions = [
    { id: 'dismiss', label: 'Dismiss', behavior: 'deny' as const },
    { id: 'implement', label: 'Implement', behavior: 'allow' as const },
  ]
  const plan = request({ name: 'CodexPlan', kind: 'plan', input: { plan: 'Do it' }, metadata, actions })
  const pending = pendingOf(agent, plan, modes)
  assert.deepEqual(pending.kind === 'permission' && pending.options.map(option => option.optionId), ['dismiss', 'implement'])
})

test('an MCP tool is approved from then on as far as Codex offers it, although its arguments are not shown', () => {
  const action = (id: string) => ({ id, label: id, behavior: 'allow' as const })
  const both = [action('mcp_persist_session'), action('mcp_persist_always')]
  const lasting = (asked: PermissionRequest) => {
    const pending = pendingOf(agent, asked, modes)
    assert.ok(pending.kind === 'permission')
    return pending.options.filter(option => option.kind === 'allow_always')
  }
  const called = form({ ...asCall, actions: both })
  assert.deepEqual(lasting(called).map(option => option.optionId), both.map(action => action.id))
  assert.deepEqual(nativeResponse(agent, called, modes, { kind: 'permission', optionId: 'mcp_persist_always' }), {
    response: { behavior: 'allow', selectedActionId: 'mcp_persist_always' },
  })
  assert.deepEqual(lasting(form({ ...asCall, actions: both.slice(0, 1) })).map(({ optionId }) => optionId), ['mcp_persist_session'])
  assert.deepEqual(lasting(form(asCall)), [])
})

test('the row of a question tells what was asked and answered, never an answer typed hidden, and a tool that only has its name is none', () => {
  const questions = [
    { id: 'colour', header: 'Colour', question: 'Which colour?', options: [{ label: 'Red' }] },
    { id: 'token', header: 'Token', question: 'Your token?', options: [], isSecret: true },
  ]
  const detail = { type: 'plain_text', text: 'Colour: Which colour?\n\nAnswers:\n\ncolour: Red\ntoken: s3cret' } as const
  const recorded = (more: object) => agent.askedIn({ name: 'request_user_input', detail, ...more })
  assert.deepEqual(recorded({ metadata: { questions } }), [{ text: 'Which colour?', answers: [] }, { text: 'Your token?', answers: [] }])
  assert.deepEqual(recorded({ metadata: { questions, answers: { colour: ['Red'], token: ['s3cret'] } } }), [
    { text: 'Which colour?', answers: ['Red'] }, { text: 'Your token?', answers: ['••••'] },
  ])
  assert.equal(recorded({}), undefined)
  assert.equal(recorded({ metadata: { questions }, mcp: { server: 'own', tool: 'request_user_input' } }), undefined)
  assert.equal(recorded({ metadata: { questions }, name: 'ask' }), undefined)
})
