/** Approval choices and the replies sent for question forms. */
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AgentPermissionRequest } from '@openatelier/backend-contract'
import { describe, expect, it } from 'vitest'
import { dictionaries } from '../src/client/locales.ts'
import { buttonLocales } from '../src/client/permission/button-locales.ts'
import { approvalButtons } from '../src/client/permission/labels.ts'
import { permissionSubject } from '../src/client/permission/subject.ts'
import { actionResponse, permissionActions } from '../src/client/permission/actions.ts'
import { parseQuestionForm, questionResponse } from '../src/client/permission/questions.ts'

const labels = { deny: 'Deny', accept: 'Allow', implement: 'Implement' }
const reject = { id: 'reject', label: labels.deny, behavior: 'deny', variant: 'danger', intent: 'dismiss' } as const
const accept = { id: 'accept', label: labels.accept, behavior: 'allow', variant: 'primary' } as const

describe('permission actions', () => {
  it.each(['bash -lc \'echo OK\'', '/bin/bash -lc \'echo OK\''])('offers both defaults without interpreting %s', (command) => {
    const request = { kind: 'tool' as const, input: { command } }
    expect(permissionActions(request, labels)).toEqual([reject, accept])
  })

  it('keeps the order and scopes even with undisplayed input and never adds actions to a nonempty list', () => {
    const actions = [
      { id: 'mcp_persist_always', behavior: 'allow' as const, label: 'Always' },
      { id: 'mcp_persist_session', behavior: 'allow' as const, label: 'This session' },
      reject,
    ]
    const request = { kind: 'tool' as const, input: { extra: true }, actions }
    const offered = permissionActions(request, labels)
    expect(offered).toEqual(actions)
    expect(offered.map(actionResponse)).toEqual([
      { behavior: 'allow', selectedActionId: 'mcp_persist_always' },
      { behavior: 'allow', selectedActionId: 'mcp_persist_session' },
      { behavior: 'deny', selectedActionId: 'reject', message: 'Denied by user' },
    ])
    expect(permissionActions({ kind: 'other', actions: [reject] }, labels)).toEqual([reject])
  })

  it('labels the default plan action and returns the exact plan action chosen', () => {
    expect(permissionActions({ kind: 'plan', actions: [] }, labels)).toEqual([reject, { ...accept, label: labels.implement }])
    const actions = [
      { ...reject, id: 'dismiss' },
      { ...accept, id: 'implement', intent: 'implement' as const },
      { ...accept, id: 'implement_resume', intent: 'implement_resume' as const, variant: 'secondary' as const },
    ]
    const offered = permissionActions({ kind: 'plan', actions }, labels)
    expect(offered).toEqual(actions)
    expect(offered.map(actionResponse)).toEqual([
      { behavior: 'deny', selectedActionId: 'dismiss', message: 'Denied by user' },
      { behavior: 'allow', selectedActionId: 'implement' },
      { behavior: 'allow', selectedActionId: 'implement_resume' },
    ])
  })

  it('never substitutes approval buttons for questions', () => {
    expect(permissionActions({ kind: 'question', actions: [accept] }, labels)).toEqual([])
    expect(permissionActions({ kind: 'question' }, labels)).toEqual([])
  })
})

const first = { id: 'one', header: 'H', question: 'First?', options: [] }
const second = { id: 'two', header: 'H', question: 'Second?', options: [] }
const choices = [{ label: 'A', description: 'Alpha', preview: 'Example' }, { label: 'B' }]

describe('question replies', () => {
  it('preserves the input and both text keys and lists every answer under the shared header', () => {
    const input = { questions: [first, second], context: { extra: true } }
    const form = parseQuestionForm(input)
    expect(form?.questions.map(question => question.id)).toEqual(['1', '2'])
    expect(questionResponse(form, [{ id: '1', selected: [], custom: ' A ' }, { id: '2', selected: [], custom: 'B' }], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': 'A', 'Second?': 'B', H: 'First?：A\nSecond?：B' } },
    })
    expect(input).not.toHaveProperty('answers')
  })

  it('cannot submit or dismiss an invalid form, including a single missing header', () => {
    for (const questions of [[], [{ question: 'First?', options: [] }, second], [{ ...first, options: null }],
      [{ ...first, options: [{ label: 1 }] }]]) {
      const form = parseQuestionForm({ questions })
      expect(form).toBeNull()
      expect(questionResponse(form, [], 'dismiss')).toBeNull()
      expect(questionResponse(form, [], 'submit')).toBeNull()
    }
  })

  it('always accepts custom text, attaches previews and identifies only secret inputs by position', () => {
    const input = { questions: [{ ...first, options: choices, isSecret: true }, second] }
    const form = parseQuestionForm(input)
    expect(form?.questions[0]).toMatchObject({ isSecret: true, options: [{ label: 'A', description: 'Alpha\nExample' }, { label: 'B' }] })
    expect(form?.secretIds).toEqual(['1'])
    expect(questionResponse(form, [{ id: '1', selected: [], custom: 'typed' }], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { H: 'First?：typed', 'First?': 'typed' } },
    })
    expect(form).not.toHaveProperty('answers')
  })

  it('omits skipped questions and dismisses a wholly skipped form', () => {
    const input = { questions: [first, second] }
    const form = parseQuestionForm(input)
    expect(questionResponse(form, [{ id: '1', selected: [] }, { id: '2', selected: ['B'] }], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { H: 'Second?：B', 'Second?': 'B' } },
    })
    expect(questionResponse(form, [{ id: '1', selected: [] }, { id: '2', selected: [] }], 'submit')).toEqual({
      behavior: 'deny', message: 'Dismissed by user',
    })
  })

  it('replaces a single choice with custom text but appends text after multiple choices in selection order', () => {
    const input = { questions: [
      { ...first, options: choices, isOther: true },
      { ...second, options: choices, allowOther: true, multiSelect: true },
    ] }
    expect(questionResponse(parseQuestionForm(input), [
      { id: '1', selected: ['A'], custom: ' C ' },
      { id: '2', selected: ['B', 'A'], custom: ' D ' },
    ], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': 'C', 'Second?': 'B, A, D', H: 'First?：C\nSecond?：B, A, D' } },
    })
  })

  it('submits optional free text on skip, including empty answers and any feedback already entered', () => {
    const input = { questions: [
      { ...first, allowEmpty: true, placeholder: 'Optional' },
      { ...second, allowEmpty: true, dismissLabel: 'Skip' },
    ] }
    const form = parseQuestionForm(input)
    expect(form?.dismissLabel).toBe('Skip')
    expect(form?.questions[0]?.placeholder).toBe('Optional')
    expect(questionResponse(form, [], 'dismiss')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': '', 'Second?': '', H: 'First?：\nSecond?：' } },
    })
    const drafts = [{ id: '1', selected: [], custom: ' ' }, { id: '2', selected: [], custom: ' Feedback ' }]
    const reply = questionResponse(form, drafts, 'dismiss')
    expect(reply).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': '', 'Second?': 'Feedback', H: 'First?：\nSecond?：Feedback' } },
    })
    expect(questionResponse(form, drafts, 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'Second?': 'Feedback', H: 'Second?：Feedback' } },
    })
  })

  it('does not send partial answers when dismissing a form with required text', () => {
    const form = parseQuestionForm({ questions: [first, { ...second, allowEmpty: true }] })
    const drafts = [{ id: '2', selected: [], custom: 'B' }]
    expect(questionResponse(form, drafts, 'dismiss')).toEqual({ behavior: 'deny', message: 'Dismissed by user' })
  })
})

describe('card content', () => {
  const request: AgentPermissionRequest = { id: 'r', provider: 'claude', name: 'Shell', kind: 'tool' }
  const copy = buttonLocales.zh
  const translate = makeTranslate(dictionaries.zh)

  it('puts the primary allow first and keeps the other scopes and the original refusal id', () => {
    const actions = [
      { ...accept, id: 'mcp_persist_always', variant: 'secondary' as const },
      { ...accept, id: 'mcp_persist_session', variant: 'secondary' as const },
      { ...reject, id: 'dismiss' }, { ...accept, id: 'allow_once' },
    ]
    const buttons = approvalButtons({ ...request, actions }, copy)
    expect(buttons.choices).toEqual([
      { id: 'allow_once', label: '只这一次', isPreselected: true },
      { id: 'mcp_persist_always', label: '以后都允许' }, { id: 'mcp_persist_session', label: '这个对话里都允许' },
    ])
    expect(buttons.deny).toMatchObject({ id: 'dismiss', label: '拒绝' })
  })

  it.each([
    ['Implement with Bypass', '按计划做，之后完全访问'], ['Implement with Auto mode', '按计划做，之后自动审查'],
    ['Implement with Bypass once', 'Implement with Bypass once'],
  ])('translates only a complete resume label: %s', (label, translated) => {
    const actions = [{ ...accept, id: 'implement_resume', label }]
    expect(approvalButtons({ ...request, actions }, copy).choices[0]?.label).toBe(translated)
  })

  it('shows the exact command, an explicit directory and reason but never invents a directory', () => {
    const detail = { type: 'shell' as const, command: 'echo hello' }
    const subject = permissionSubject({ ...request, detail: { ...detail, cwd: '/other' }, description: 'check' }, '/project', translate)
    expect(subject).toMatchObject({ command: detail.command, location: { path: '/other' }, description: '它给的理由：check' })
    expect(subject).not.toHaveProperty('caution')
    expect(permissionSubject({ ...request, detail }, '/project', translate)).not.toHaveProperty('location')
  })

  it('shows edits outside the project, and plan text from metadata before input', () => {
    const detail = { type: 'edit' as const, filePath: '/elsewhere/file', oldString: 'a', newString: 'b' }
    expect(permissionSubject({ ...request, detail }, '/project', translate)).toMatchObject({
      changes: [{ path: detail.filePath, oldText: 'a', newText: 'b' }], description: '不在这个项目里',
    })
    const plan = { ...request, kind: 'plan' as const, input: { plan: 'first' } }
    expect(permissionSubject(plan, '', translate).document).toBe('first')
    expect(permissionSubject({ ...plan, metadata: { planText: 'new' } }, '', translate).document).toBe('new')
  })

  it('uses the plan label for the sole approval instead of a one-time tool grant', () => {
    const plan = { ...request, kind: 'plan' as const, actions: [reject, accept] }
    expect(approvalButtons(plan, copy)).toMatchObject({ allowLabel: '按计划做', choices: [{ id: 'accept', label: '按计划做' }] })
  })

  it('includes the search location and restrictions that the detail does not carry', () => {
    const detail = { type: 'search' as const, query: 'test' }
    const input = { path: '/other', glob: '*.ts', type: 'ts' }
    const card = permissionSubject({ ...request, detail, input }, '/project', translate)
    expect(card.location?.path).toBe('/other')
    expect(card.description).toContain('不在这个项目里')
    expect(card.description).toContain('*.ts')
    expect(card.description).toContain('只搜 ts 类型的文件')
  })

  it('names moves and empty files beside a drawn patch and calls out omitted changes', () => {
    const unifiedDiff = [
      'diff --git a/a b/a', '@@ -1 +1 @@', '-old', '+new',
      'diff --git a/b b/c', 'rename from b', 'rename to /other/c',
      'diff --git a/empty b/empty', '--- /dev/null', '+++ b/empty', '...[2 more files omitted]',
    ].join('\n')
    const detail = { type: 'edit' as const, filePath: 'a', unifiedDiff }
    const card = permissionSubject({ ...request, detail }, '/project', translate)
    expect(card.changes?.[0]).toMatchObject({ path: 'a', oldText: 'old', newText: 'new' })
    expect(card.description).toContain('b → /other/c')
    expect(card.description).toContain('empty')
    expect(card.description).toContain('改动太长')
    expect(card.description).toContain('不在这个项目里')
  })

  it('does not hide a MultiEdit behind a file name', () => {
    const input = { edits: [{ old_string: 'A', new_string: 'B' }, { old_string: 'C', new_string: 'D' }] }
    const card = permissionSubject({ ...request, input, name: 'MultiEdit', detail: { type: 'edit', filePath: 'a' } }, '/project', translate)
    expect(JSON.parse(card.command!)).toEqual(input)
  })

  it.each(['codex', 'my-relay'])('does not show the MCP elicitation schema for %s even with a null id', (provider) => {
    const mcp = { server: 'Test', tool: 'search' }
    const metadata = { elicitationId: null }
    const form = { mode: 'form', requestedSchema: { type: 'object' } }
    const tool = permissionSubject({ ...request, provider, metadata, mcp, input: form }, '/project', translate)
    expect(tool).not.toHaveProperty('command')
    expect(permissionSubject({ ...request, provider, metadata, input: form }, '', translate)).not.toHaveProperty('command')
    expect(tool).toMatchObject({ reason: '要用这个工具吗？', description: 'Test · search' })
  })

  it('makes hidden separators and direction changes visible without altering the submitted request', () => {
    const detail = { type: 'shell' as const, command: 'echo a\u202e\u2066b\u00a0\u200bx\n\t👩‍💻' }
    const card = permissionSubject({ ...request, detail }, '/project', translate)
    expect(card.command).toBe('echo a⟨U+202E⟩⟨U+2066⟩b⟨U+00A0⟩⟨U+200B⟩x\n\t👩‍💻')
    expect(card).not.toHaveProperty('caution')
    expect(detail.command).toContain('\u202e')
  })

  it('preserves MCP inputs and allows only refusal for an unreadable question', () => {
    const input = { questions: [{ question: 'Missing header' }], requestedSchema: 'real argument' }
    const mcp = { server: 'Test', tool: 'read' }
    const card = permissionSubject({ ...request, input, mcp }, '', translate)
    expect(card.reason).toBe('要用这个工具吗？')
    expect(card.description).toBe('Test · read')
    expect(JSON.parse(card.command!)).toEqual(input)
    const question = { ...request, kind: 'question' as const, input }
    expect(permissionSubject(question, '', translate).rejectOnly).toBe(true)
    expect(approvalButtons(question, copy)).toMatchObject({ choices: [], deny: { behavior: 'deny' } })
  })
})
