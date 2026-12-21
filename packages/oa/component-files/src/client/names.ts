/**
 * Whether what is typed can be a name in a folder (目录树规格 3.5). The Host checks again when it is asked; this says so
 * while the user types.
 * @module
 */

/** What is said of a name being typed. An `error` cannot be used. */
export interface NameVerdict {
  readonly level: 'error' | 'warning' | 'info'
  readonly key: 'name.empty' | 'name.slash' | 'name.dots' | 'name.gap' | 'name.taken' | 'name.throughFile' | 'name.spaces' | 'name.folders'
  readonly params: Readonly<Record<string, string>>
}

/** An entry of the folder the name is for. */
export interface Sibling {
  readonly name: string
  readonly type: 'file' | 'directory' | 'other'
}

const SEPARATOR = '/'

/** Most Mac disks take names that differ in case, or in how a letter is composed, for the same. */
function sameNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}

function siblingNamed(siblings: readonly Sibling[], name: string): Sibling | undefined {
  const key = sameNameKey(name)
  return siblings.find(sibling => sameNameKey(sibling.name) === key)
}

/**
 * The names a path being typed is made of.
 * @param text - what is typed.
 * @returns the names; a separator at the end asks for a folder and is not one of them.
 */
export function partsOf(text: string): readonly string[] {
  return text.replace(/\/$/u, '').split(SEPARATOR)
}

function verdict(level: NameVerdict['level'], key: NameVerdict['key'], params: NameVerdict['params'] = {}): NameVerdict {
  return { level, key, params }
}

function problemOf(parts: readonly string[], text: string): NameVerdict | undefined {
  if (text.trim() === '') return verdict('error', 'name.empty')
  if (parts.some(part => part === '.' || part === '..')) return verdict('error', 'name.dots')
  if (parts.includes('')) return verdict('error', 'name.gap')
  return undefined
}

function spacesAround(text: string): NameVerdict | undefined {
  return text === text.trim() ? undefined : verdict('warning', 'name.spaces')
}

/**
 * Check the name of a new entry, which may go through folders: `a/b/c.ts`.
 * @param text - what is typed.
 * @param siblings - what is in the folder it goes into.
 * @returns the most important thing to say; undefined when there is nothing.
 */
export function checkNewName(text: string, siblings: readonly Sibling[]): NameVerdict | undefined {
  const parts = partsOf(text)
  const problem = problemOf(parts, text)
  if (problem !== undefined) return problem
  const [first = '', ...rest] = parts
  const there = siblingNamed(siblings, first)
  if (there !== undefined && rest.length === 0) return verdict('error', 'name.taken', { name: there.name })
  if (there !== undefined && there.type !== 'directory') return verdict('error', 'name.throughFile', { name: there.name })
  const spaces = spacesAround(text)
  if (spaces !== undefined) return spaces
  return rest.length === 0 ? undefined : verdict('info', 'name.folders', { count: String(rest.length) })
}

/**
 * Check another name for an entry.
 * @param text - what is typed.
 * @param current - the entry's name now.
 * @param siblings - what is in its folder, itself included.
 * @returns the most important thing to say; undefined when there is nothing.
 */
export function checkOtherName(text: string, current: string, siblings: readonly Sibling[]): NameVerdict | undefined {
  if (text.includes(SEPARATOR)) return verdict('error', 'name.slash')
  const problem = problemOf([text], text)
  if (problem !== undefined) return problem
  const there = siblingNamed(siblings.filter(sibling => sibling.name !== current), text)
  return there === undefined ? spacesAround(text) : verdict('error', 'name.taken', { name: there.name })
}

/**
 * How much of a file's name is selected when it gets another: all but the extension.
 * @param name - the name.
 * @param isFolder - a folder's name has no extension.
 * @returns the length from the start.
 */
export function stemLength(name: string, isFolder: boolean): number {
  const dot = name.lastIndexOf('.')
  return isFolder || dot <= 0 ? name.length : dot
}
