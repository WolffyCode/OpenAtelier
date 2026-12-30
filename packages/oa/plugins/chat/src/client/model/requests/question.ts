/**
 * Adapted for OpenAtelier from Paseo c0accf57, packages/app/src/components/question-form-card-core.ts
 * and question-form-card.tsx. Copyright (c) 2025-present Mohamed Boudra.
 * Apache-2.0, see src/client/views/LICENSE-Apache-2.0.txt.
 */
import type { AgentPermissionRequest, AgentPermissionResponse, RemoteError } from '@openatelier/contracts-backend'
import type { PermissionResult } from '../types.ts'

interface Question {
  header: string
  question: string
  options: { label: string; description?: string; preview?: string }[]
  multiSelect: boolean
  allowEmpty: boolean
  secret: boolean
  writable: boolean
  placeholder?: string
}

export interface QuestionForm {
  questions: readonly Question[]
  page: number
  collapsed: boolean
  answers: readonly { picked: readonly number[]; text: string }[]
}

export type QuestionAction =
  | { type: 'page'; page: number }
  | { type: 'collapse' }
  | { type: 'pick'; index: number }
  | { type: 'write'; text: string }

function string(value: unknown) {
  return typeof value === 'string' ? value : undefined
}

export function readForm(input: AgentPermissionRequest['input']): QuestionForm | undefined {
  if (!Array.isArray(input?.questions) || !input.questions.length) return
  const questions: Question[] = []
  for (const q of input.questions) {
    if (typeof q?.question !== 'string' || typeof q.header !== 'string' || !Array.isArray(q.options)) return
    const options: Question['options'] = []
    for (const item of q.options) {
      if (typeof item?.label !== 'string') return
      options.push({ label: item.label, description: string(item.description), preview: string(item.preview) })
    }
    questions.push({
      header: q.header, question: q.question, options, multiSelect: q.multiSelect === true,
      allowEmpty: q.allowEmpty === true, secret: input.isSecret === true || q.isSecret === true,
      writable: !options.length || q.allowOther === true || q.isOther === true, placeholder: string(q.placeholder),
    })
  }
  return { questions, page: 0, collapsed: false, answers: questions.map(() => ({ picked: [], text: '' })) }
}

export function editForm(form: QuestionForm, action: QuestionAction): QuestionForm {
  const { page, questions } = form
  if (action.type === 'collapse') return { ...form, collapsed: !form.collapsed }
  if (action.type === 'page') return questions[action.page] ? { ...form, page: action.page } : form
  const q = questions[page]!
  const answers = [...form.answers]
  const { picked, text } = answers[page]!
  if (action.type === 'write') {
    if (!q.writable) return form
    answers[page] = { text: action.text, picked: !q.multiSelect && action.text ? [] : picked }
  } else {
    if (!q.options[action.index]) return form
    const next = new Set(q.multiSelect ? picked : [])
    if (picked.includes(action.index)) next.delete(action.index)
    else next.add(action.index)
    answers[page] = { picked: [...next], text: q.multiSelect ? text : '' }
  }
  return { ...form, answers }
}

export function unanswered(form: QuestionForm) {
  return form.questions.flatMap((q, i) => {
    const answer = form.answers[i]!
    return answer.picked.length || (q.writable && (answer.text.trim() || q.allowEmpty)) ? [] : [i + 1]
  })
}

/** An optional question with choices stays out of the reply. One without choices is sent as an empty string. */
function answerText(q: Question, { picked, text }: QuestionForm['answers'][number]) {
  const parts = picked.map(index => q.options[index]!.label)
  if (text.trim()) parts.push(text.trim())
  if (!parts.length && q.options.length) return
  return parts.join(', ')
}

export function questionResponse(
  request: AgentPermissionRequest, form: QuestionForm | undefined, dismiss: boolean,
): AgentPermissionResponse | undefined {
  if (!form) return
  const optional = form.questions.every(q => q.allowEmpty && !q.options.length)
  if (dismiss && !optional) return { behavior: 'deny', message: 'Dismissed by user' }
  if (!dismiss && unanswered(form).length) return
  const answers = Object.fromEntries(form.questions.flatMap((q, i) => {
    const value = dismiss ? '' : answerText(q, form.answers[i]!)
    return value === undefined ? [] : [[q.header, value], [q.question, value]]
  }))
  return { behavior: 'allow', updatedInput: { ...request.input, answers } }
}

/** Judge by what was accepted. Another window may have answered while this one was dismissing. */
export function isDismissal({ resolution }: PermissionResult) {
  if (resolution.behavior === 'deny') return true
  const answers = resolution.updatedInput?.answers
  return !!answers && typeof answers === 'object' && Object.values(answers).every(answer => answer === '')
}

/** A failure can quote the request it rejects. Only its text and code may outlive a secret answer. */
export function withoutSecrets(error: RemoteError, form: QuestionForm | undefined): RemoteError {
  const secrets = form?.questions.flatMap((q, i) => {
    const text = form.answers[i]!.text.trim()
    return q.secret && text ? [text, JSON.stringify(text).slice(1, -1)] : []
  })
  if (!secrets?.length) return error
  const message = secrets.reduce((shown, secret) => shown.replaceAll(secret, '••••'), error.message)
  return { name: error.name, message, ...(error.code && { code: error.code }) }
}
