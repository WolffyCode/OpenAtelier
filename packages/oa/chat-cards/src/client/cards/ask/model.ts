/** A questionnaire and the user's single combined reply. */
import type { FenceReading } from '../../../contract.ts'
import { fieldsOf, lineOf, listOf } from '../../model/fields.ts'
import { readJson } from '../../model/json.ts'

interface Option { name: string; summary?: string | undefined; recommended: boolean }
interface Question { icon?: string | undefined
  question: string
  label: string
  options: Option[]
  multiple: boolean
  custom: boolean
  initial: string[] }

/** Questions in display order. */
export interface Questionnaire { title?: string | undefined; questions: Question[] }

/** Decode a form. @param code - body. @param growing - incomplete input. @returns a usable form or the original. */
export function readAsk(code: string, growing: boolean): FenceReading<Questionnaire> | undefined {
  const raw = fieldsOf(readJson(code, growing))
  const questions: Question[] = []
  for (const item of listOf(raw.questions).slice(0, 24)) {
    const field = fieldsOf(item)
    const question = lineOf(field.question)
    if (!question) {
      if (growing) break
      return undefined
    }
    const options = listOf(field.options).slice(0, 12).flatMap((value) => {
      const option = fieldsOf(value)
      const name = lineOf(option.name ?? value)
      return name ? [{ name, summary: lineOf(option.summary), recommended: option.recommended === true }] : []
    })
    const multiple = field.multiple === true
    const initial = options.filter(option => field.answer === option.name || listOf(field.answer).includes(option.name))
      .map(option => option.name).slice(0, multiple ? options.length : 1)
    questions.push({ icon: lineOf(field.icon), question, label: lineOf(field.label) ?? question,
      multiple, options, initial, custom: !options.length || field.custom === true })
  }
  if (!questions.length) return undefined
  return { kind: 'card', data: { title: lineOf(raw.title), questions } }
}

/** Match every label, in order. @param form - original questions. @param messages - subsequent replies. @returns submitted values. */
export function answered(form: Questionnaire, messages: readonly string[]): string[] | undefined {
  for (const message of messages) {
    const [, ...lines] = message.split('\n')
    if (form.questions.length !== lines.length) continue
    const values = form.questions.map(({ label }, i) => {
      const line = lines[i] ?? ''
      return line.startsWith(`${label}：`) ? line.slice(label.length + 1) : ''
    })
    if (values.every(Boolean)) return values
  }
  return undefined
}
