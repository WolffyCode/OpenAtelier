/**
 * Absolute paths of a tree's entries, as the disk writes them. A path that comes from the system, with a paste, a drop or
 * its own picker, has the letters that can be taken apart, as é and が, always taken apart, however the disk writes them.
 * @module
 */

const SEPARATOR = '/'

/**
 * One spelling for all that a path may be composed of.
 * @param path - a path, or a name.
 * @returns what paths of one item have in common.
 */
export function composed(path: string): string {
  return path.normalize('NFC')
}

/**
 * Whether two lists are of the same paths, in any order and however their letters are composed.
 * @param first - items, none of them twice.
 * @param second - others, none of them twice.
 * @returns true when they are.
 */
export function haveSamePaths(first: readonly { readonly path: string }[], second: readonly { readonly path: string }[]): boolean {
  const paths = new Set(second.map(({ path }) => composed(path)))
  return first.length === second.length && first.every(({ path }) => paths.has(composed(path)))
}

/**
 * The folder an entry is in.
 * @param path - the entry's absolute path.
 * @returns the folder's, without a separator at its end unless it is the root of the disk.
 */
export function folderPathOf(path: string): string {
  return path.slice(0, path.lastIndexOf(SEPARATOR)) || SEPARATOR
}

/**
 * The path of an entry in a folder.
 * @param folder - the folder's absolute path.
 * @param name - the entry's name, or names on the way to it.
 * @returns the entry's absolute path.
 */
export function pathIn(folder: string, name: string): string {
  return folder.endsWith(SEPARATOR) ? `${folder}${name}` : `${folder}${SEPARATOR}${name}`
}
