/**
 * Paths as the user types and reads them. What style they are in is told by the home folder: one that begins with `/` is of
 * a Mac or Linux.
 * @module
 */
import { foldName } from './names.ts'

/** One step of a path, from the disk down. */
export interface PathStep {
  readonly name: string
  readonly path: string
}

const HOME_MARK = '~'
const BEGINS_LIKE_A_PATH = /^(?:\/|~|[A-Za-z]:[\\/])/u
const DISK = /^(?:\/|[A-Za-z]:[\\/])/u

function separatorOf(path: string): string {
  return path.startsWith('/') || path.startsWith(HOME_MARK) ? '/' : '\\'
}

function lastSeparator(path: string): number {
  return Math.max(path.lastIndexOf('/'), separatorOf(path) === '\\' ? path.lastIndexOf('\\') : -1)
}

/**
 * Whether what is in the search field is a path to go to.
 * @param typed - what was typed.
 * @returns false for something to search for.
 */
export function isPath(typed: string): boolean {
  return BEGINS_LIKE_A_PATH.test(typed)
}

/**
 * Put a name behind a folder.
 * @param folder - the folder's path.
 * @param name - the name.
 * @returns the path of the item.
 */
export function pathIn(folder: string, name: string): string {
  const separator = separatorOf(folder)
  return folder.endsWith(separator) ? folder + name : folder + separator + name
}

/**
 * The folder an item is in.
 * @param path - the item's absolute path.
 * @returns the folder's path; undefined for a disk.
 */
export function folderOf(path: string): string | undefined {
  const disk = DISK.exec(path)?.[0] ?? ''
  if (path.length <= disk.length) return undefined
  return path.slice(0, Math.max(disk.length, lastSeparator(path)))
}

/**
 * An item's own name.
 * @param path - its absolute path.
 * @returns the last name; the path itself for a disk.
 */
export function nameOf(path: string): string {
  return folderOf(path) === undefined ? path : path.slice(lastSeparator(path) + 1)
}

/**
 * Every folder on the way to an item, the item last.
 * @param path - its absolute path.
 * @param diskName - what the disk is called.
 * @returns the steps, the disk first.
 */
export function stepsTo(path: string, diskName: (disk: string) => string): readonly PathStep[] {
  const steps: PathStep[] = []
  for (let at: string | undefined = path; at !== undefined; at = folderOf(at)) {
    steps.unshift({ name: folderOf(at) === undefined ? diskName(at) : nameOf(at), path: at })
  }
  return steps
}

/**
 * A path as it is shown.
 * @param path - an absolute path.
 * @param home - the home folder; undefined while it is not known.
 * @returns `~/…` for what is in the home folder of a Mac or Linux.
 */
export function shownPath(path: string, home: string | undefined): string {
  if (home === undefined || separatorOf(home) !== '/') return path
  if (path === home) return HOME_MARK
  return path.startsWith(`${home}/`) ? HOME_MARK + path.slice(home.length) : path
}

/** A typed path taken apart. */
export interface TypedPath {
  /** Where it leads, without a separator at its end. */
  readonly target: string
  /** The folder its last name is looked for in. */
  readonly folder: string
  /** The last name as far as it is typed; empty when the path ends with a separator. */
  readonly lastName: string
}

/**
 * Take a typed path apart.
 * @param typed - what was typed; {@link isPath} holds for it.
 * @param home - the home folder.
 * @returns the folder it is in, and the name typed so far.
 */
export function readPath(typed: string, home: string): TypedPath {
  const isHome = typed === HOME_MARK
  const isInHome = typed.startsWith(`${HOME_MARK}/`)
  const full = isHome || isInHome ? home + typed.slice(1) : typed
  if (isHome) return { target: home, folder: home, lastName: '' }
  const at = lastSeparator(full)
  const disk = DISK.exec(full)?.[0] ?? ''
  const folder = full.slice(0, Math.max(disk.length, at))
  const lastName = full.slice(at + 1)
  return { folder, lastName, target: lastName === '' ? folder : full }
}

/**
 * Go on with a typed path as far as only one way leads.
 * @param typed - what was typed.
 * @param names - the folders its last name may become.
 * @returns the path with the one name and a separator, or with what several names begin with; unchanged for none.
 */
export function completedPath(typed: string, names: readonly string[]): string {
  const [first, ...others] = names
  if (first === undefined) return typed
  const separator = separatorOf(typed)
  const before = typed === HOME_MARK ? HOME_MARK + separator : typed.slice(0, lastSeparator(typed) + 1)
  if (others.length === 0) return before + first + separator
  let length = first.length
  while (!others.every(name => foldName(name).startsWith(foldName(first.slice(0, length))))) length -= 1
  return before + first.slice(0, length)
}

/**
 * A folder as it is typed to go on from it.
 * @param folder - its path.
 * @returns the path with a separator at its end.
 */
export function folderAsTyped(folder: string): string {
  const separator = separatorOf(folder)
  return folder.endsWith(separator) ? folder : folder + separator
}
