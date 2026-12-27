/** Approval choices and the replies sent for question forms. */
import { describe, expect, it } from 'vitest'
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
  it('preserves the input and both text keys when the second answer overwrites a shared header', () => {
    const input = { questions: [first, second], context: { extra: true } }
    const form = parseQuestionForm(input)
    expect(form?.questions.map(question => question.showTextInput)).toEqual([true, true])
    expect(questionResponse(form, [{ text: ' A ' }, { text: 'B' }], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': 'A', 'Second?': 'B', H: 'B' } },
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

  it('requires a choice for option-only questions even with allowEmpty or stray text', () => {
    const input = { questions: [{ ...first, options: choices, allowEmpty: true }] }
    const form = parseQuestionForm(input)
    expect(form?.questions[0]).toMatchObject({ options: choices, showTextInput: false })
    expect(questionResponse(form, [{ text: 'ignored' }], 'submit')).toBeNull()
    expect(questionResponse(form, [{ selected: new Set([1]), text: 'ignored' }], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { H: 'B', 'First?': 'B' } },
    })
    expect(questionResponse(form, [], 'dismiss')).toEqual({ behavior: 'deny', message: 'Dismissed by user' })
  })

  it('replaces a single choice with custom text but appends text after multiple choices in selection order', () => {
    const input = { questions: [
      { ...first, options: choices, isOther: true },
      { ...second, options: choices, allowOther: true, multiSelect: true },
    ] }
    expect(questionResponse(parseQuestionForm(input), [
      { selected: new Set([0]), text: ' C ' },
      { selected: new Set([1, 0]), text: ' D ' },
    ], 'submit')).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': 'C', 'Second?': 'B, A, D', H: 'B, A, D' } },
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
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': '', 'Second?': '', H: '' } },
    })
    const drafts = [{ text: ' ' }, { text: ' Feedback ' }]
    const reply = questionResponse(form, drafts, 'dismiss')
    expect(reply).toEqual({
      behavior: 'allow', updatedInput: { ...input, answers: { 'First?': '', 'Second?': 'Feedback', H: 'Feedback' } },
    })
    expect(questionResponse(form, drafts, 'submit')).toEqual(reply)
  })

  it('does not send partial answers when dismissing a form with required text', () => {
    const form = parseQuestionForm({ questions: [first, { ...second, allowEmpty: true }] })
    const drafts = [{ text: ' ' }, { text: 'B' }]
    expect(questionResponse(form, drafts, 'submit')).toBeNull()
    expect(questionResponse(form, drafts, 'dismiss')).toEqual({ behavior: 'deny', message: 'Dismissed by user' })
  })
})
