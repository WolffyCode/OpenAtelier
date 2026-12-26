/** Claude Code's own tool input behind the daemon's detail, and its AskUserQuestion form. */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import type { Answer } from '@openatelier/agent-contracts/public'
import type { PermissionRequest, RecordedCall } from '@openatelier/agent-directory-paseo'
import { nativeResponse, pendingOf as pendingWith } from '../../agent-directory-paseo/src/interactions.ts'
import { usable } from '../../agent-directory-paseo/src/catalog.ts'
import { commandList } from '../../agent-directory-paseo/src/commands.ts'
import { standing } from '../../agent-directory-paseo/tests/configured.ts'
import { claudeCode } from '../src/agent.ts'

const claude = claudeCode({
  settings: '/none/settings.json', sessions: '/none', projects: '/none', agents: '/none/agents',
}, standing())
const request = (patch: Partial<PermissionRequest> = {}): PermissionRequest => ({ id: 'p1', provider: 'claude', name: 'Bash', kind: 'tool', ...patch })
const question = (questions: unknown) => request({ name: 'AskUserQuestion', kind: 'question', input: { questions } })
const modes = [{ id: 'default', label: 'Default' }, { id: 'acceptEdits', label: 'Accept edits' }]
const pendingOf = (agent: typeof claude, asked: PermissionRequest) => pendingWith(agent, asked, modes)
const decisions = (asked: PermissionRequest) => {
  const pending = pendingOf(claude, asked)
  return pending.kind === 'permission' ? pending.options.map(option => option.kind) : undefined
}
const allow: Answer = { kind: 'permission', optionId: 'accept' }

const shell = { type: 'shell', command: 'npm test' } as const
const edit = { type: 'edit', filePath: '/p/a.ts', oldString: 'foo', newString: 'bar' } as const
const editInput = { file_path: '/p/a.ts', old_string: 'foo', new_string: 'bar' }
/** What Claude Code suggests with an ordinary call. */
const suggestions = [
  { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] },
  { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
]
const bash = (settings: object) => request({ input: { command: 'npm test', ...settings }, detail: shell, suggestions })
const once = ['reject_once', 'allow_once']
/** Everything the card warns of. */
const warnings = (asked: PermissionRequest) => {
  const pending = pendingOf(claude, asked)
  assert.ok(pending.kind === 'permission')
  const { outsideSandbox, runsInBackground, replacesAll, unshown, refusalOnly } = pending
  const all = { outsideSandbox, runsInBackground, replacesAll, unshown, refusalOnly }
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined))
}

test('a call that runs in the background, leaves the sandbox or replaces every match says each, and is approved once only', () => {
  for (const ordinary of [bash({}), bash({ run_in_background: false, dangerouslyDisableSandbox: false, timeout: 5, description: 'Tests' })]) {
    assert.deepEqual(warnings(ordinary), {})
    assert.deepEqual(decisions(ordinary), once)
  }
  for (const [exceptional, expected] of [
    [bash({ run_in_background: true }), { runsInBackground: true }],
    [bash({ dangerouslyDisableSandbox: true }), { outsideSandbox: true }],
    [bash({ run_in_background: true, dangerouslyDisableSandbox: true }), { outsideSandbox: true, runsInBackground: true }],
    [request({ name: 'Edit', input: { ...editInput, replace_all: true }, detail: edit, suggestions }), { replacesAll: true }],
  ] as const) {
    assert.deepEqual(warnings(exceptional), expected)
    assert.deepEqual(decisions(exceptional), once)
    // The input goes to Claude Code as it asked, and no rule or mode with it.
    assert.deepEqual(nativeResponse(claude, exceptional, modes, allow), { response: { behavior: 'allow', selectedActionId: 'accept' } })
    for (const optionId of ['p1:always:session', 'p1:always:project', 'p1:mode:acceptEdits']) {
      assert.throws(() => nativeResponse(claude, exceptional, modes, { kind: 'permission', optionId }), { code: 'invalid' })
    }
  }
})

test('a setting with a value that is neither true nor false, or one not known, is shown as it came', () => {
  const setting = (name: string, value: string) => ({ kind: 'setting', name, value })
  for (const [value, text] of [['true', '"true"'], [1, '1'], [null, 'null'], [{ on: true }, '{"on":true}'], [[true], '[true]']] as const) {
    for (const name of ['run_in_background', 'dangerouslyDisableSandbox']) {
      assert.deepEqual(warnings(bash({ [name]: value })), { unshown: [setting(name, text)] })
    }
    const all = request({ name: 'Edit', input: { ...editInput, replace_all: value }, detail: edit, suggestions })
    assert.deepEqual([warnings(all), decisions(all)], [{ unshown: [setting('replace_all', text)] }, once])
  }
  // All three at once, one of them understood, and one that belongs to another tool.
  const all = bash({ run_in_background: true, dangerouslyDisableSandbox: 'yes', replace_all: true, wantsUnfiltered: true })
  assert.deepEqual([warnings(all), decisions(all)], [{ runsInBackground: true, unshown: [
    setting('dangerouslyDisableSandbox', '"yes"'), setting('replace_all', 'true'), setting('wantsUnfiltered', 'true'),
  ] }, once])
})

test('a tool shown in its own view names every field that view does not know, and any other tool is shown whole', () => {
  const setting = (name: string, value: string) => ({ kind: 'setting', name, value })
  const path = '/p/a.txt'
  for (const [asked, unshown] of [
    [request({ name: 'Write', input: { file_path: path, content: 'x', mode: 'append', follow_symlinks: true }, detail: { type: 'write', filePath: path, content: 'x' }, suggestions }), [
      setting('mode', '"append"'), setting('follow_symlinks', 'true'),
    ]],
    [request({ name: 'WebFetch', input: { url: 'https://a.example', prompt: 'Sum up', method: 'POST' }, detail: { type: 'fetch', url: 'https://a.example', prompt: 'Sum up' }, suggestions }), [setting('method', '"POST"')]],
    [request({ name: 'Read', input: { file_path: path, limit: 5, recursive: true }, detail: { type: 'read', filePath: path, limit: 5 }, suggestions }), [setting('recursive', 'true')]],
    // A known field with a value the view cannot show.
    [bash({ timeout: { ms: 5 } }), [setting('timeout', '{"ms":5}')]],
  ] as const) {
    assert.deepEqual([warnings(asked), decisions(asked)], [{ unshown }, once], asked.name)
  }
  const input = { description: 'Look', prompt: 'Do it', mode: 'bypassPermissions', run_in_background: true }
  for (const [name, detail] of [
    ['Agent', { type: 'sub_agent', description: 'Look', log: '' }], ['Skill', { type: 'plain_text', label: 'x' }], ['constructor', { type: 'unknown', input, output: null }],
  ] as const) {
    const pending = pendingOf(claude, request({ name, input, detail }))
    assert.deepEqual(pending.kind === 'permission' && [pending.detail, pending.unshown], [{ kind: 'call', tool: name, input: JSON.stringify(input, null, 2) }, undefined])
  }
})

test('a field of an MCP tool means what its server says, and is shown with the whole input', () => {
  const input = { run_in_background: true, dangerouslyDisableSandbox: 'x', replace_all: true }
  const call = { type: 'unknown', input, output: null } as const
  const named = request({ name: 'mcp__docs__find', mcp: { server: 'docs', tool: 'find' }, input, detail: call })
  assert.deepEqual([warnings(named), decisions(named)], [{}, once])
  const pending = pendingOf(claude, named)
  assert.deepEqual(pending.kind === 'permission' && pending.detail, { kind: 'call', server: 'docs', tool: 'find', input: JSON.stringify(input, null, 2) })
  const nameless = request({ name: 'mcp__docs__find', input, detail: call })
  assert.deepEqual([warnings(nameless), decisions(nameless)], [{ unshown: [{ kind: 'server' }] }, once])
})

test('a command shown other than it runs can only be refused, and a forged allow is refused', () => {
  const other = bash({ command: 'npm test && rm -rf .', run_in_background: true })
  assert.deepEqual([warnings(other), decisions(other)], [{ runsInBackground: true, refusalOnly: 'command-differs' }, ['reject_once']])
  assert.throws(() => nativeResponse(claude, other, modes, allow), { code: 'invalid' })
  // One that is no text cannot be compared, so it does not match either.
  assert.equal(warnings(bash({ command: ['npm', 'test'] })).refusalOnly, 'command-differs')
})

test('an edit that only deletes and a file without content are shown, though the daemon leaves the empty text out', () => {
  const deletes = request({ name: 'Edit', input: { ...editInput, new_string: '' }, detail: { type: 'edit', filePath: '/p/a.ts', oldString: 'foo' } })
  const empty = request({ name: 'Write', input: { file_path: '/p/b.ts', content: '' }, detail: { type: 'write', filePath: '/p/b.ts' } })
  const changes = [deletes, empty].map((asked) => {
    const pending = pendingOf(claude, asked)
    return pending.kind === 'permission' && [pending.detail, pending.unshown]
  })
  assert.deepEqual(changes, [
    [{ kind: 'files', changes: [{ path: '/p/a.ts', before: 'foo', after: '' }] }, undefined],
    [{ kind: 'files', changes: [{ path: '/p/b.ts', before: null, after: '' }] }, undefined],
  ])
})

test('a search is approved with the place it looks in, and names a setting that is not shown', () => {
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
  for (const nowhere of [{}, { path: '', glob: '', type: '' }]) assert.deepEqual([shown(grep(nowhere)), warnings(grep(nowhere))], [[content, 2], {}])
  const glob = request({ name: 'Glob', input: { pattern: 'token', path: '/etc' }, detail: { ...detail, toolName: 'glob' } })
  assert.deepEqual(shown(glob), [{ kind: 'search', where: 'files', query: 'token', path: '/etc' }, 2])
  const web = request({ name: 'WebSearch', input: { query: 'token', blocked_domains: ['a.example'] }, detail: { ...detail, toolName: 'web_search' } })
  assert.deepEqual(shown(web), [{ kind: 'search', where: 'web', query: 'token' }, 2])
  for (const [asked, name, value] of [[grep({ paths: ['/etc'] }), 'paths', '["/etc"]'], [grep({ path: ['/etc'] }), 'path', '["/etc"]'], [grep({ follow: true }), 'follow', 'true'],
    [grep({ path: 5 }), 'path', '5'], [grep({ glob: true }), 'glob', 'true'], [grep({ type: ' ' }), 'type', '" "']] as const) {
    assert.deepEqual([warnings(asked), decisions(asked)], [{ unshown: [{ kind: 'setting', name, value }] }, once])
  }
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

test('the row of a question tells what was asked and answered, and a tool that only has its name is none', () => {
  const recorded = (detail: RecordedCall['detail'], more: Partial<RecordedCall> = {}) => claude.askedIn({ name: 'AskUserQuestion', detail, ...more })
  const waiting = { type: 'unknown', input: { questions: asked }, output: null } as const
  assert.deepEqual(recorded(waiting), [{ text: 'Which colour?', answers: [] }, { text: 'Which sizes?', answers: [] }])
  const text = 'Which colour?\nRed\n\nWhich sizes?\nM, S\nor so\n\nSee above'
  assert.deepEqual(recorded({ type: 'plain_text', label: 'Which colour?', text }), [
    { text: 'Which colour?', answers: ['Red'] }, { text: 'Which sizes?', answers: ['M, S\nor so\n\nSee above'] },
  ])
  assert.equal(recorded(waiting, { mcp: { server: 'own', tool: 'AskUserQuestion' } }), undefined)
  assert.equal(recorded(waiting, { name: 'Ask' }), undefined)
  assert.equal(recorded({ type: 'unknown', input: { questions: 'none' }, output: null }), undefined)
  assert.equal(recorded({ type: 'plain_text', label: 'x' }), undefined)
})

test('questions that cannot be shown faithfully fall back to a request that can only be refused', () => {
  for (const unclear of [
    undefined, 'no', [], [null], [{ question: ' ', options: [] }], [{ question: 'Q', options: 'none' }], [{ question: 'Q', options: [{ label: '' }] }],
    [{ question: 'Q', options: [null] }], [{ question: 'Q', options: [] }, { question: 'Q', options: [] }],
  ]) {
    assert.deepEqual(decisions(question(unclear)), ['reject_once'], JSON.stringify(unclear))
  }
})

test('suggested rules and mode changes never become approval actions', () => {
  const proposed = request({ name: 'Edit', suggestions, detail: edit, input: editInput })
  assert.deepEqual(decisions(proposed), once)
  assert.deepEqual(nativeResponse(claude, proposed, modes, allow).response, { behavior: 'allow', selectedActionId: 'accept' })
})

test('only conversation actions reserve their names and aliases when Claude reports commands', () => {
  const own = ['add-dir', 'branch', 'clear', 'exit', 'plan']
  const others = [
    'agents', 'allowed-tools', 'bashes', 'checkpoint', 'color', 'continue', 'diff', 'effort', 'export', 'fast', 'focus',
    'marketplace', 'memory', 'model', 'name', 'permissions', 'plugin', 'plugins', 'rename', 'resume', 'rewind', 'skills',
    'tasks', 'undo', 'workflow-launch-exec',
  ]
  const reported = [...own, 'fork', 'new', 'quit', 'q', ...others].map(name => ({ name, description: name, argumentHint: '' }))
  const offered = usable(claude)
  assert.deepEqual(commandList(claude, [], offered).map(command => command.name), own)
  const listed = commandList(claude, reported, offered)
  assert.deepEqual(listed.filter(command => command.runner === 'app').map(command => command.name), own)
  assert.deepEqual(listed.filter(command => command.runner === 'agent').map(command => command.name), others)
})
