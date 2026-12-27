/** Question forms keep the original input for submission and address drafts by position, not by header. */
import type { AgentPermissionRequest, AgentPermissionResponse } from '@openatelier/backend-contract'

interface Option {
  label: string
  description: string | undefined
  preview: string | undefined
}

interface Question {
  header: string
  question: string
  options: Option[]
  multiSelect: boolean
  showTextInput: boolean
  allowEmpty: boolean
  placeholder: string | undefined
}

interface QuestionForm {
  input: NonNullable<AgentPermissionRequest['input']>
  questions: Question[]
  dismissLabel: string | undefined
}

interface Draft {
  selected?: ReadonlySet<number>
  text?: string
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

    const options: Option[] = []
    for (const choice of item.options) {
      if (!isRecord(choice) || typeof choice.label !== 'string') return null
      options.push({
        label: choice.label,
        description: optionalText(choice.description),
        preview: optionalText(choice.preview),
      })
    }
    dismissLabel ||= optionalText(item.dismissLabel) || undefined
    questions.push({
      header: item.header,
      question: item.question,
      options,
      multiSelect: item.multiSelect === true,
      showTextInput: options.length === 0 || item.allowOther === true || item.isOther === true,
      allowEmpty: item.allowEmpty === true,
      placeholder: optionalText(item.placeholder),
    })
  }
  return { input, questions, dismissLabel }
}

/**
 * @param form - The parsed form, including the unmodified request input.
 * @param drafts - Checked option indices and free text in question order.
 * @param intent - Whether the user submitted the answers or dismissed the form.
 * @returns The reply, or null when there is no form or a required answer is missing on submit.
 */
export function questionResponse(
  form: QuestionForm | null, drafts: readonly Draft[], intent: 'submit' | 'dismiss',
): AgentPermissionResponse | null {
  if (!form) return null
  if (intent === 'dismiss' && form.questions.some(item => !item.allowEmpty || item.options.length > 0)) {
    return { behavior: 'deny', message: 'Dismissed by user' }
  }

  const answers: Record<string, string> = {}
  for (const [index, item] of form.questions.entries()) {
    const draft = drafts[index]
    const text = item.showTextInput ? draft?.text?.trim() : undefined
    const values: string[] = []
    if (!text || item.multiSelect) {
      for (const option of draft?.selected ?? []) {
        const choice = item.options[option]
        if (!choice) return null
        values.push(choice.label)
      }
    }
    if (text) values.push(text)
    if (values.length === 0) {
      if (!item.showTextInput || !item.allowEmpty) return null
      // Only optional free-text prompts send an explicit empty answer.
      if (item.options.length > 0) continue
    }
    const answer = values.join(', ')
    answers[item.header] = answer
    answers[item.question] = answer
  }
  return { behavior: 'allow', updatedInput: { ...form.input, answers } }
}
