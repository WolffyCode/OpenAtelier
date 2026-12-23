/** Readers for untrusted data: a field that is missing, of another type or too long is absent, never guessed. */

/** Characters of a one-line text; more is cut. */
const MAX_LINE = 300
/** Items of a list; more are dropped. */
const MAX_ITEMS = 2000

/** An object of unknown shape. */
export type Fields = Readonly<Record<string, unknown>>

/**
 * Read an object.
 * @param value - anything.
 * @returns the object; an empty one for anything else.
 */
export function fieldsOf(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : {}
}

/**
 * Read a list.
 * @param value - anything.
 * @returns its items; none for anything else.
 */
export function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value.slice(0, MAX_ITEMS) : []
}

/**
 * Read a text of one line.
 * @param value - anything.
 * @returns the text without line breaks and control characters; undefined when it is blank or not a text.
 */
export function lineOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const line = value.replaceAll(/[\u0000-\u001F\u007F\u2028\u2029]+/gu, ' ').trim()
  if (line === '') return undefined
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line
}

/**
 * Read a number.
 * @param value - anything.
 * @returns the number; undefined for anything else, a number written as text included.
 */
export function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * Read one of a few words.
 * @param value - anything.
 * @param words - the words.
 * @returns the word; undefined for another one.
 */
export function wordOf<Word extends string>(value: unknown, words: readonly Word[]): Word | undefined {
  return words.find(word => word === value)
}

/**
 * Put a name from outside into a message the user sends: shorter, and never a line of its own.
 * @param name - a checked line.
 * @returns the name.
 */
export function nameInMessage(name: string): string {
  const MAX_NAME = 120
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name
}
