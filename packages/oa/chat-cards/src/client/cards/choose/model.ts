/** A choice an agent offers: a question and a few ways to go, one of which the user takes. */
import type { FenceReading } from '../../../contract.ts'
import { fieldsOf, lineOf, listOf, nameInMessage, numberOf, wordOf } from '../../model/fields.ts'
import { readJson } from '../../model/json.ts'

/** What speaks for an option, what it costs, and what goes wrong with it. */
export interface ChoicePoint {
  readonly kind: 'good' | 'cost' | 'bad'
  readonly text: string
}

/** One way to go. */
export interface ChoiceOption {
  readonly name: string
  readonly summary: string | undefined
  readonly icon: string | undefined
  /** The one number that matters most, with what it counts and how good it is. */
  readonly value: string | undefined
  readonly unit: string | undefined
  readonly caption: string | undefined
  readonly rating: 'good' | 'fair' | 'bad' | undefined
  readonly points: readonly ChoicePoint[]
  /** Still being written: it cannot be taken yet. */
  readonly isGrowing: boolean
}

/** The whole choice. */
export interface Choice {
  /** Undefined only while it is being written. */
  readonly question: string | undefined
  readonly detail: string | undefined
  readonly options: readonly ChoiceOption[]
  /** The option the agent recommends. */
  readonly recommended: number | undefined
}

/** The card's id. */
export const CHOOSE_CARD_ID = '@openatelier/chat-cards/choose'

const MIN_OPTIONS = 2

function optionOf(value: unknown): Omit<ChoiceOption, 'name' | 'isGrowing'> & { readonly name: string | undefined; readonly isRecommended: boolean } {
  const fields = fieldsOf(value)
  const points = listOf(fields.points).flatMap((item): ChoicePoint[] => {
    const point = fieldsOf(item)
    const kind = wordOf(point.kind, ['good', 'cost', 'bad'])
    const text = lineOf(point.text)
    return kind === undefined || text === undefined ? [] : [{ kind, text }]
  })
  return {
    name: lineOf(fields.name), summary: lineOf(fields.summary), icon: lineOf(fields.icon),
    value: numberOf(fields.value)?.toString() ?? lineOf(fields.value), unit: lineOf(fields.unit), caption: lineOf(fields.caption),
    rating: wordOf(fields.rating, ['good', 'fair', 'bad']), points, isRecommended: fields.recommended === true,
  }
}

/**
 * Read a choice from the body of its fence.
 * @param text - the body, a JSON object.
 * @param isWriting - whether more is coming.
 * @returns the choice; plain lines when it offers less than a choice; undefined when it is something else.
 */
export function readChoice(text: string, isWriting: boolean): FenceReading<Choice> | undefined {
  const whole = readJson(text, false)
  const isGrowing = isWriting && whole === undefined
  if (isGrowing && !/^\s*(?:\{|$)/u.test(text)) return undefined
  const fields = fieldsOf(isGrowing ? readJson(text, true) : whole)
  const question = lineOf(fields.question)
  const detail = lineOf(fields.detail)
  const read = listOf(fields.options).map(optionOf)
  const options = read.flatMap(({ name, isRecommended: _isRecommended, ...option }, index): ChoiceOption[] => (
    name === undefined ? [] : [{ ...option, name, isGrowing: isGrowing && index === read.length - 1 }]
  ))
  const recommended = read.filter(option => option.name !== undefined).findIndex(option => option.isRecommended)
  const choice: Choice = { question, detail, options, recommended: recommended === -1 ? undefined : recommended }
  if (isGrowing) return { kind: 'card', data: choice }

  const isComplete = question !== undefined && options.length >= MIN_OPTIONS && options.length === read.length
    && options.every(option => option.summary !== undefined)
  if (isComplete) return { kind: 'card', data: choice }
  const lines = [question, detail, ...read.flatMap(option => [
    joined([option.name, option.summary], ' — '), joined([joined([option.value, option.unit], ' '), option.caption], ' — '),
    ...option.points.map(point => `· ${point.text}`),
  ])].filter(line => line !== undefined)
  return lines.length === 0 ? undefined : { kind: 'text', lines }
}

function joined(parts: readonly (string | undefined)[], between: string): string | undefined {
  const there = parts.filter(part => part !== undefined)
  return there.length === 0 ? undefined : there.join(between)
}

/**
 * Say which option the user takes.
 * @param sentence - the sentence with `{name}` in it.
 * @param name - the option.
 * @returns the message.
 */
export function takingMessage(sentence: string, name: string): string {
  const [before = '', after = ''] = sentence.split('{name}')
  const isLatinAfterHan = /\p{Script=Han}$/u.test(before) && /^[\dA-Z]/iu.test(name)
  return `${before}${isLatinAfterHan ? ' ' : ''}${nameInMessage(name)}${after}`
}

/**
 * Find the option that was taken, so a choice looks the same when the conversation is opened again.
 * @param options - the options.
 * @param messages - what the user wrote after the choice.
 * @param sentences - the sentence in every language, as the language may have changed since.
 * @returns the option's index; undefined when none was taken.
 */
export function takenOption(
  options: readonly ChoiceOption[], messages: readonly string[], sentences: readonly string[],
): number | undefined {
  for (const message of messages) {
    const said = message.trim()
    const taken = options.findIndex(({ name }) => sentences.some(sentence => takingMessage(sentence, name) === said))
    if (taken !== -1) return taken
  }
  return undefined
}
