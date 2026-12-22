/** Codex's approvals behind the daemon's detail, and its request_user_input form. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Answer } from '@openatelier/agent-contracts/public'
import type { PermissionRequest } from '@openatelier/agent-directory-paseo'
import { nativeResponse, pendingOf } from '../../agent-directory-paseo/src/interactions.ts'
import { codex } from '../src/agent.ts'
import { callIn, commandDirectoryIn, leavesSandbox, unshownIn } from '../src/requests.ts'

const agent = codex('/none/config.toml')
// The modes Paseo 0.22.2 reports for Codex; full access acts without asking.
const modes = [{ id: 'auto', label: 'Auto' }, { id: 'auto-review', label: 'Auto review' }, { id: 'full-access', label: 'Full access', isUnattended: true }]
const request = (patch: Partial<PermissionRequest>): PermissionRequest => ({ id: 'p1', provider: 'codex', name: 'CodexBash', kind: 'tool', ...patch })
const decisions = (asked: PermissionRequest) => {
  const pending = pendingOf(agent, asked, modes)
  return pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined
}
const allow: Answer = { kind: 'permission', optionId: 'p1:allow' }
const metadata = { itemId: 'i1', threadId: 't1', turnId: 'u1' }
const twoFiles = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n\ndiff --git a/b.ts b/b.ts\n--- /dev/null\n+++ b/b.ts\n@@ -0,0 +1 @@\n+c'

test('a command and a change whose whole diff is shown can be approved', () => {
  const command = request({ input: { command: 'npm test', cwd: '/p' }, detail: { type: 'shell', command: 'npm test', cwd: '/p' }, metadata })
  const change = request({ name: 'CodexFileChange', detail: { type: 'edit', filePath: '/p/a.ts', unifiedDiff: twoFiles }, metadata })
  for (const shown of [command, change]) {
    assert.equal(unshownIn(shown), undefined, shown.name)
    assert.deepEqual(decisions(shown), ['allow_once', 'reject_once'], shown.name)
    assert.deepEqual(nativeResponse(agent, shown, modes, allow).response, { behavior: 'allow' })
  }
})

test('a change cut short, a change without content and an MCP elicitation can only be refused', () => {
  const cut = `${twoFiles.slice(0, 40)}\n...[truncated 9000 chars]`
  const omitted = `${twoFiles}\n\n...[3 more files omitted]`
  for (const hidden of [
    request({ name: 'CodexFileChange', detail: { type: 'edit', filePath: '/p/a.ts', unifiedDiff: cut }, metadata }),
    request({ name: 'CodexFileChange', detail: { type: 'edit', filePath: '/p/a.ts', unifiedDiff: omitted }, metadata }),
    request({ name: 'CodexFileChange', detail: { type: 'unknown', input: { reason: 'write outside' }, output: null }, metadata }),
    request({ name: 'docs.find', mcp: { server: 'docs', tool: 'find' }, input: { mode: 'form', requestedSchema: null, url: null }, metadata: { threadId: 't1', serverName: 'docs' } }),
    request({ name: 'CodexMcpElicitation', input: { mode: 'form', requestedSchema: null, url: null }, metadata: { threadId: 't1', serverName: 'docs' } }),
  ]) {
    assert.equal(typeof unshownIn(hidden), 'string', JSON.stringify(hidden.detail ?? hidden.name))
    assert.deepEqual(decisions(hidden), ['reject_once'])
    assert.throws(() => nativeResponse(agent, hidden, modes, allow), { code: 'invalid' })
  }
})

const question = (questions: unknown) => request({ name: 'request_user_input', kind: 'question', input: { questions }, metadata })
const asked = [
  { id: 'colour', header: 'Colour', question: 'Which colour?', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }], isOther: true },
  { id: 'token', header: 'Token', question: 'Paste the token', options: [], isSecret: true },
]

test('questions keep their id, header and secrecy, and answers go back keyed by header', () => {
  assert.deepEqual(pendingOf(agent, question(asked), modes), { kind: 'question', requestId: 'p1', toolCallId: 'i1', questions: [
    { id: 'colour', header: 'Colour', text: 'Which colour?', multiple: false, allowText: true, secret: false, required: true, choices: [
      { id: '0', label: 'Red', description: 'warm' }, { id: '1', label: 'Blue', description: '' },
    ] },
    { id: 'token', header: 'Token', text: 'Paste the token', multiple: false, allowText: true, secret: true, required: true, choices: [] },
  ] })
  const answer: Answer = { kind: 'question', answers: [{ questionId: 'token', choiceIds: [], text: ' s3cret ' }, { questionId: 'colour', choiceIds: ['1'] }] }
  assert.deepEqual(nativeResponse(agent, question(asked), modes, answer).response, { behavior: 'allow', updatedInput: { answers: { Colour: 'Blue', Token: 's3cret' } } })
  // Without isOther only the options can be chosen.
  const closed = [{ ...asked[0], isOther: false }]
  assert.throws(() => nativeResponse(agent, question(closed), modes, { kind: 'question', answers: [{ questionId: 'colour', choiceIds: [], text: 'Green' }] }), { code: 'invalid' })
  // An answer is required: the daemon would otherwise answer with the first option.
  assert.throws(() => nativeResponse(agent, question(asked), modes, { kind: 'question', answers: [{ questionId: 'colour', choiceIds: ['0'] }] }), { code: 'invalid' })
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
    return pending.kind === 'permission' && [leavesSandbox(asked), pending.outsideSandbox, pending.toolCallId]
  })
  assert.deepEqual(marks, [[true, true, 'i1'], [false, undefined, 'i1']])
  const shown = pendingOf(agent, command, modes)
  assert.deepEqual(shown.kind === 'permission' && [shown.reason, shown.detail], ['Needs network access', { kind: 'exec', command: 'curl example.com', cwd: '/p' }])
  const split = pendingOf(agent, change, modes)
  assert.deepEqual(split.kind === 'permission' && split.detail.kind === 'files' && split.detail.changes.map(({ path }) => path), ['a.ts', 'b.ts'])
  // A question and an MCP request stay inside.
  assert.equal(leavesSandbox(question(asked)), false)
})

test('a plan is approved together with the mode it is carried out in, and nothing is approved for good', () => {
  const plan = request({ name: 'CodexPlan', kind: 'plan', input: { plan: 'Do it' }, metadata })
  const pending = pendingOf(agent, plan, modes)
  assert.deepEqual(pending.kind === 'permission' && pending.options.map(option => [option.kind, 'modeId' in option ? option.modeId : undefined]), [
    ['allow_once', 'read-only'], ['allow_once', 'auto'], ['reject_once', undefined],
  ])
  assert.ok(!decisions(request({ input: { command: 'ls', cwd: '/p' }, detail: { type: 'shell', command: 'ls', cwd: '/p' }, metadata }))?.includes('allow_always'))
})
