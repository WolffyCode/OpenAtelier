/** Claude Code's own tool input behind the daemon's detail, and its AskUserQuestion form. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Answer } from '@openatelier/agent-contracts/public'
import type { PermissionRequest } from '@openatelier/agent-directory-paseo'
import { nativeResponse, pendingOf as pendingWith } from '../../agent-directory-paseo/src/interactions.ts'
import { usable } from '../../agent-directory-paseo/src/catalog.ts'
import { commandList } from '../../agent-directory-paseo/src/commands.ts'
import { claudeCode } from '../src/agent.ts'
import { appCommands } from '../src/commands.ts'
import { lastingIn, modesAfter, unshownIn } from '../src/requests.ts'

const claude = claudeCode({ state: '/none/.claude.json', settings: '/none/settings.json', plugins: '/none/plugins', sessions: '/none', agents: '/none/agents' })
const request = (patch: Partial<PermissionRequest> = {}): PermissionRequest => ({ id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool', ...patch })
const question = (questions: unknown) => request({ name: 'AskUserQuestion', kind: 'question', input: { questions } })
const modes = [{ id: 'default', label: 'Default' }, { id: 'acceptEdits', label: 'Accept edits' }]
const pendingOf = (agent: typeof claude, asked: PermissionRequest) => pendingWith(agent, asked, modes)
const decisions = (asked: PermissionRequest) => {
  const pending = pendingOf(claude, asked)
  return pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined
}
const allow: Answer = { kind: 'permission', optionId: 'p1:allow' }

test('a call whose own input does more than its detail shows can only be refused, and a forged allow is refused', () => {
  const edit = { type: 'edit', filePath: '/p/a.ts', oldString: 'foo', newString: 'bar' } as const
  const editInput = { file_path: '/p/a.ts', old_string: 'foo', new_string: 'bar' }
  const command = { type: 'shell', command: 'npm test' } as const
  const input = { a: 1 }
  const call = { type: 'unknown', input, output: null } as const
  // The same material without the widening field stays approvable, wherever the command runs.
  for (const shown of [
    request({ name: 'Edit', input: editInput, detail: edit }), request({ input: { command: 'npm test' }, detail: command }),
    request({ input: { command: 'npm test', run_in_background: false }, detail: command }),
    request({ name: 'mcp__docs__find', mcp: { server: 'docs', tool: 'find' }, input, detail: call }),
  ]) {
    assert.deepEqual(decisions(shown), ['allow_once', 'reject_once'], shown.name)
  }
  for (const wide of [
    request({ name: 'Edit', input: { ...editInput, replace_all: true }, detail: edit }),
    request({ input: { command: 'npm test', run_in_background: true }, detail: command }),
    request({ input: { command: 'npm test', dangerouslyDisableSandbox: true }, detail: command }),
    // Anything but a plain false may be read as on.
    request({ input: { command: 'npm test', run_in_background: 'true' }, detail: command }),
    request({ input: { command: 'npm test', dangerouslyDisableSandbox: null }, detail: command }),
    request({ input: { command: 'npm test && rm -rf .' }, detail: command }),
    request({ name: 'mcp__docs__find', input, detail: call }),
  ]) {
    assert.equal(typeof unshownIn(wide), 'string', wide.name)
    assert.deepEqual(decisions(wide), ['reject_once'], wide.name)
    assert.throws(() => nativeResponse(claude, wide, modes, allow), { code: 'invalid' })
  }
})

test('a search is approved with the place it looks in, and only refused when something else decides that', () => {
  const detail = { type: 'search', query: 'token' } as const
  const grep = (input: Record<string, unknown>) => request({ name: 'Grep', input: { pattern: 'token', ...input }, detail: { ...detail, toolName: 'grep' } })
  const shown = (asked: PermissionRequest) => {
    const pending = pendingOf(claude, asked)
    return pending.kind === 'permission' ? [pending.detail, pending.options.length] : undefined
  }
  const content = { kind: 'search', where: 'contents', query: 'token' }
  assert.deepEqual(shown(grep({ path: '/Users/me/.config', glob: '*.json', type: 'js', output_mode: 'content', '-n': true, head_limit: 5 })), [
    { ...content, path: '/Users/me/.config', glob: '*.json', fileType: 'js' }, 2,
  ])
  assert.deepEqual(shown(grep({})), [content, 2])
  const glob = request({ name: 'Glob', input: { pattern: 'token', path: '/etc' }, detail: { ...detail, toolName: 'glob' } })
  assert.deepEqual(shown(glob), [{ kind: 'search', where: 'files', query: 'token', path: '/etc' }, 2])
  const web = request({ name: 'WebSearch', input: { query: 'token', blocked_domains: ['a.example'] }, detail: { ...detail, toolName: 'web_search' } })
  assert.deepEqual(shown(web), [{ kind: 'search', where: 'web', query: 'token' }, 2])
  assert.deepEqual([grep({ paths: ['/etc'] }), grep({ path: ['/etc'] }), grep({ follow: true })].map(decisions), Array(3).fill(['reject_once']))
})

test('a directory in the command\'s input is not where it runs: Claude Code takes none', () => {
  const pending = pendingOf(claude, request({ input: { command: 'rm -rf build', cwd: '/tmp/safe' }, detail: { type: 'shell', command: 'rm -rf build', cwd: '/tmp/safe' } }))
  assert.deepEqual(pending.kind === 'permission' && [pending.detail, pending.directoryUnknown], [{ kind: 'exec', command: 'rm -rf build' }, true])
})

const asked = [
  { question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] },
  { question: 'Which sizes?', options: [{ label: 'S' }, { label: 'M' }], multiSelect: true },
]

test('questions keep their full text, choices and free-text answer, and answers go back keyed by the question text', () => {
  assert.deepEqual(pendingOf(claude, question(asked)), { kind: 'question', requestId: 'p1', questions: [
    { id: 'Which colour?', header: 'Colour', text: 'Which colour?', multiple: false, allowText: true, secret: false, required: true, choices: [
      { id: '0', label: 'Red', description: 'warm' }, { id: '1', label: 'Blue', description: '' },
    ] },
    { id: 'Which sizes?', text: 'Which sizes?', multiple: true, allowText: true, secret: false, required: true, choices: [
      { id: '0', label: 'S', description: '' }, { id: '1', label: 'M', description: '' },
    ] },
  ] })
  const answer: Answer = { kind: 'question', answers: [
    { questionId: 'Which sizes?', choiceIds: ['1', '0'], text: ' XL ' }, { questionId: 'Which colour?', choiceIds: [], text: 'Green' },
  ] }
  const answers = { 'Which colour?': 'Green', 'Which sizes?': 'M, S, XL' }
  assert.deepEqual(nativeResponse(claude, question(asked), modes, answer).response, { behavior: 'allow', updatedInput: { answers } })
})

test('questions that cannot be shown faithfully fall back to a request that can only be refused', () => {
  for (const unclear of [
    undefined, 'no', [], [null], [{ question: ' ', options: [] }], [{ question: 'Q', options: 'none' }], [{ question: 'Q', options: [{ label: '' }] }],
    [{ question: 'Q', options: [null] }], [{ question: 'Q', options: [] }, { question: 'Q', options: [] }],
  ]) {
    assert.deepEqual(decisions(question(unclear)), ['reject_once'], JSON.stringify(unclear))
  }
})

test('the rules Claude Code suggests can be approved from then on, for good only when it would save them', () => {
  const rules = [{ toolName: 'Bash', ruleContent: 'npm test:*' }, { toolName: 'WebFetch' }]
  const suggest = (destination: string, extra: object = {}) => request({
    suggestions: [{ type: 'addRules', behavior: 'allow', destination, rules, ...extra }],
  })
  const saved = lastingIn(suggest('localSettings'))
  assert.deepEqual(saved.map(({ scope, rule }) => [scope, rule]), [['session', 'Bash(npm test:*)\nWebFetch'], ['project', 'Bash(npm test:*)\nWebFetch']])
  // A rule without content covers whatever the tool does.
  assert.deepEqual(saved.map(({ wholeTools }) => wholeTools), [['WebFetch'], ['WebFetch']])
  assert.ok(!('wholeTools' in lastingIn(suggest('session', { rules: rules.slice(0, 1) }))[0]!))
  assert.deepEqual(saved[1]?.updatedPermissions, [{ type: 'addRules', rules, behavior: 'allow', destination: 'localSettings' }])
  assert.deepEqual(lastingIn(suggest('session')).map(({ scope }) => scope), ['session'])
  assert.deepEqual(lastingIn(suggest('localSettings', { behavior: 'deny' })), [])
  assert.deepEqual(lastingIn(suggest('localSettings', { rules: [...rules, { ruleContent: 'x' }] })), [])
})

test('a plan goes on with edits allowed or asking each time, and an edit may let the next ones through', () => {
  assert.deepEqual(modesAfter(request({ name: 'ExitPlanMode', kind: 'plan' })), ['default', 'acceptEdits'])
  const edit = request({ name: 'Edit', suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] })
  assert.deepEqual([modesAfter(edit), modesAfter({ ...edit, suggestions: [] })], [['acceptEdits'], []])
})

test('every command OpenAtelier carries out itself is listed, and none of them is sent as text', () => {
  const reported = appCommands.map(({ name }) => ({ name, description: 'its own', argumentHint: '' }))
  const listed = commandList(claude, [...reported, { name: 'context', description: 'Usage', argumentHint: '' }], usable(claude))
  const names = (runner: string) => listed.filter(command => command.runner === runner).map(({ name }) => name)
  assert.deepEqual([names('app'), names('agent')], [appCommands.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b)), ['context']])
})
