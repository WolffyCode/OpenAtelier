/** Question forms keep the original input for submission and address drafts by position, not by header. */
import type { AskUserQuestionAnswerItem, AskUserQuestionOption } from '@deepseek-ai/dsh-user-questions/types'
import type { AgentPermissionRequest, AgentPermissionResponse } from '@openatelier/backend-contract'

interface Question {
  id: string
  header: string
  question: string
  options: AskUserQuestionOption[]
  multiSelect: boolean
  isSecret: boolean
  allowEmpty: boolean
  placeholder: string | undefined
}

interface QuestionForm {
  input: NonNullable<AgentPermissionRequest['input']>
  questions: Question[]
  secretIds: string[]
  dismissLabel: string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

/**
 * @param input - The question request's tool input.
 * @returns The entire form, or null when any question or choice lacks a required field.
 */
export function parseQuestionForm(input: AgentPermissionRequest['input']): QuestionForm | null {
  if (!input || !Array.isArray(input.questions) || !input.questions.length) return null

  const questions: Question[] = []
  let dismissLabel: string | undefined
  for (const item of input.questions) {
    if (!isRecord(item) || typeof item.header !== 'string' || typeof item.question !== 'string') return null
    if (!Array.isArray(item.options)) return null

    const options: AskUserQuestionOption[] = []
    for (const choice of item.options) {
      if (!isRecord(choice) || typeof choice.label !== 'string') return null
      const description = [optionalText(choice.description), optionalText(choice.preview)].filter(Boolean).join('\n')
      options.push({ label: choice.label, ...(description ? { description } : {}) })
    }
    dismissLabel ||= optionalText(item.dismissLabel) || undefined
    questions.push({
      id: String(questions.length + 1),
      header: item.header,
      question: item.question,
      options,
      multiSelect: item.multiSelect === true,
      isSecret: item.isSecret === true,
      allowEmpty: item.allowEmpty === true,
      placeholder: optionalText(item.placeholder),
    })
  }
  const secretIds = questions.filter(question => question.isSecret).map(question => question.id)
  return { input, questions, secretIds, dismissLabel }
}

/**
 * Match the question card's ordinal ids to both keys used by providers. Empty selections are skips.
 * @param form - Parsed questions and the unmodified request input.
 * @param drafts - The card's selected labels and custom answers, never a persisted draft.
 * @param intent - Whether the user submitted the answers or dismissed the form.
 * @returns The reply, or null for a malformed form.
 */
export function questionResponse(
  form: QuestionForm | null, drafts: readonly AskUserQuestionAnswerItem[], intent: 'submit' | 'dismiss',
): AgentPermissionResponse | null {
  if (!form) return null
  const optionalFeedback = form.questions.every(item => item.allowEmpty && !item.options.length)
  const dismissed = { behavior: 'deny', message: 'Dismissed by user' } as const
  const allSkipped = drafts.every(draft => !draft.selected.length && !draft.custom?.trim())
  const dismiss = intent === 'dismiss' || allSkipped
  if (dismiss && !optionalFeedback) return dismissed

  const byId = new Map(drafts.map(draft => [draft.id, draft]))
  const answers = new Map<string, string>()
  const headers = new Map<string, number>()
  for (const { header } of form.questions) headers.set(header, (headers.get(header) ?? 0) + 1)
  for (const item of form.questions) {
    const draft = byId.get(item.id)
    const custom = draft?.custom?.trim()
    const selected = draft?.selected ?? []
    if (!dismiss && !custom && !selected.length) continue
    const values = custom && !item.multiSelect ? [] : [...selected]
    if (custom) values.push(custom)
    const answer = values.join(', ')
    // Codex reads the header instead of the question, even when several questions share it.
    if (headers.get(item.header) === 1) answers.set(item.header, answer)
    else {
      const line = `${item.question}：${answer}`
      const previous = answers.get(item.header)
      answers.set(item.header, previous ? `${previous}\n${line}` : line)
    }
    if (item.question !== item.header) answers.set(item.question, answer)
  }
  return { behavior: 'allow', updatedInput: { ...form.input, answers: Object.fromEntries(answers) } }
}
