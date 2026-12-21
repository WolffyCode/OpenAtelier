/**
 * From the places the browser names to paths on disk. A place is names under a tree's directory; `..` and absolute
 * names are refused, and before anything is changed the folder it is in is followed through every link and must still
 * be in that directory. The item itself is never followed: a link is moved, copied and trashed as a link.
 * @module
 */
import { lstat, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { TreePlace } from '../types.ts'
import { failure, failureOf } from './failures.ts'

/** What joins the names of a {@link TreePlace}, on every system. */
export const NAME_SEPARATOR = '/'
const RESERVED_NAMES: ReadonlySet<string> = new Set(['', '.', '..'])

/** An item to change: the real path of its folder, and its name in it. */
export interface ItemPlace {
  readonly folder: string
  readonly name: string
  /** {@link folder} and {@link name} together. */
  readonly path: string
}

/**
 * Refuse a name no item can have.
 * @param name - one name.
 * @throws `file-change/invalid-name` for an empty name, `.`, `..`, and one with a separator or a NUL.
 */
export function assertName(name: string): void {
  const hasSeparator = name.includes(NAME_SEPARATOR) || name.includes(sep)
  if (RESERVED_NAMES.has(name) || hasSeparator || name.includes('\0')) throw failure('file-change/invalid-name', name)
}

/**
 * The names of a place, each checked.
 * @param place - what the browser sent.
 * @returns the names from the tree's directory down; none for the directory itself.
 * @throws `file-change/outside` when the directory is not absolute or a name is not one.
 */
export function namesOf(place: TreePlace): readonly string[] {
  if (!isAbsolute(place.root) || place.root.includes('\0')) throw failure('file-change/outside', place.root)
  if (place.path === '') return []
  const names = place.path.split(NAME_SEPARATOR)
  const isBroken = names.some(name => RESERVED_NAMES.has(name) || name.includes('\0') || (sep !== NAME_SEPARATOR && name.includes(sep)))
  if (isBroken) throw failure('file-change/outside', place.path)
  return names
}

/**
 * Where a place is on disk, as written: links on the way are not followed yet.
 * @param place - what the browser sent.
 * @returns the absolute path.
 */
export function pathOf(place: TreePlace): string {
  return join(place.root, ...namesOf(place))
}

/**
 * Whether a path is a folder or in it. Both are real paths.
 * @param path - the path asked about.
 * @param folder - the folder.
 * @returns true for the folder itself too.
 */
export function isWithin(path: string, folder: string): boolean {
  const way = relative(folder, path)
  return way === '' || (way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way))
}

/**
 * The folder a place names, to put something into.
 * @param place - the folder's place.
 * @returns its real path.
 * @throws `file-change/not-found`, `file-change/not-a-folder`, `file-change/no-permission`; `file-change/outside` when a link on
 *   the way leads out of the tree's directory.
 */
export async function folderToChange(place: TreePlace): Promise<string> {
  const path = pathOf(place)
  try {
    const [root, folder] = await Promise.all([realpath(place.root), realpath(path)])
    if (!isWithin(folder, root)) throw failure('file-change/outside', path)
    if (!(await stat(folder)).isDirectory()) throw failure('file-change/not-a-folder', path)
    return folder
  } catch (error) {
    throw failureOf(error, path)
  }
}

/**
 * The item a place names, to change it.
 * @param place - the item's place.
 * @returns its folder's real path and its name; whether it is there is not asked.
 * @throws `file-change/protected` for the tree's directory itself, and what {@link folderToChange} throws for its folder.
 */
export async function itemToChange(place: TreePlace): Promise<ItemPlace> {
  const names = namesOf(place)
  const name = names.at(-1)
  if (name === undefined) throw failure('file-change/protected', place.root)
  const folder = await folderToChange({ root: place.root, path: names.slice(0, -1).join(NAME_SEPARATOR) })
  return { folder, name, path: join(folder, name) }
}

/**
 * Whether anything is at a path; a link counts as itself, a broken one too.
 * @param path - an absolute path.
 * @returns true when something is there.
 */
export async function isThere(path: string): Promise<boolean> {
  return (await lstat(path).catch(absentWhenMissing)) !== undefined
}

/**
 * For `catch` on a look at a path: a missing item is an answer, not a failure.
 * @param error - what the look threw.
 * @returns undefined when nothing is there.
 * @throws the error otherwise.
 */
export function absentWhenMissing(error: unknown): undefined {
  const { code } = failureOf(error, '')
  if (code === 'file-change/not-found') return undefined
  throw error
}
