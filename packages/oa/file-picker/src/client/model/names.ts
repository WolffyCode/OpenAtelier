/**
 * Names of files as the picker compares, checks and makes them. A Mac may keep a name decomposed, so every comparison is of
 * the composed form, and never by the rules of one language: in Turkish `I` has another small letter.
 * @module
 */

/** Letters typed one after another within this time belong together. */
const TYPED_TOGETHER_MS = 800
const FORBIDDEN_IN_NAMES = /[/\\:\0]/u

/** Letters typed on the listing so far, and when the last of them was. */
export interface TypedLetters {
  readonly letters: string
  readonly at: number
}

/** The part of a composed name that matched, `[start, end)`. */
export interface NameHit {
  readonly start: number
  readonly end: number
}

/**
 * The form names are compared in.
 * @param text - a name, or what was typed.
 * @returns it composed and in lower case.
 */
export function foldName(text: string): string {
  return text.normalize('NFC').toLowerCase()
}

/**
 * Add a typed letter.
 * @param before - the letters typed before, if any.
 * @param letter - the new one.
 * @param at - when it was typed, in milliseconds.
 * @returns the letters that belong together now.
 */
export function typedOn(before: TypedLetters | undefined, letter: string, at: number): TypedLetters {
  const isGoingOn = before !== undefined && at - before.at < TYPED_TOGETHER_MS
  return { letters: isGoingOn ? before.letters + letter : letter, at }
}

/**
 * Find what was typed in a name.
 * @param name - the name.
 * @param query - what was typed.
 * @returns where it is in the composed name; undefined when it is not there or nothing was typed.
 */
export function hitIn(name: string, query: string): NameHit | undefined {
  const wanted = foldName(query)
  const start = wanted === '' ? -1 : foldName(name).indexOf(wanted)
  return start < 0 ? undefined : { start, end: start + wanted.length }
}

/**
 * The extension of a file's name.
 * @param name - the name.
 * @returns it in lower case without the dot; empty for none, and for `.zshrc`, which is all name.
 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/**
 * How much of a name is selected for writing another.
 * @param name - the name.
 * @param isFolder - a folder's name has no extension.
 * @returns the number of characters before the extension.
 */
export function stemLengthOf(name: string, isFolder: boolean): number {
  const extension = isFolder ? '' : extensionOf(name)
  return extension === '' ? name.length : name.length - extension.length - 1
}

/** Why a name cannot be given. */
export type NameProblem = 'invalid' | 'taken'

/**
 * Check a name before it is asked for.
 * @param name - the name.
 * @param others - the names beside it.
 * @returns what is wrong with it, if anything.
 */
export function problemOf(name: string, others: readonly string[]): NameProblem | undefined {
  if (name === '' || name === '.' || name === '..' || FORBIDDEN_IN_NAMES.test(name)) return 'invalid'
  const folded = foldName(name)
  return others.some(other => foldName(other) === folded) ? 'taken' : undefined
}

/**
 * A name nothing has yet: `name`, else `name 2`, `name 3`, the number before the extension.
 * @param name - the name wished for.
 * @param isFolder - a folder's name has no extension.
 * @param others - the names there are.
 * @returns the first that is free.
 */
export function freeName(name: string, isFolder: boolean, others: readonly string[]): string {
  const taken = new Set(others.map(foldName))
  const stem = name.slice(0, stemLengthOf(name, isFolder))
  const ending = name.slice(stem.length)
  let free = name
  for (let count = 2; taken.has(foldName(free)); count += 1) free = `${stem} ${count}${ending}`
  return free
}
