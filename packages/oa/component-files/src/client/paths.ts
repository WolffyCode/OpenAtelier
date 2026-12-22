/**
 * Absolute paths of a tree's entries, as the disk writes them. A path that comes from the system, with a paste, a drop or
 * its own picker, has the letters that can be taken apart, as é and が, always taken apart, however the disk writes them.
 * @module
 */

const SEPARATOR = '/'

/** All but what the system leaves as it is: signs and Chinese characters that look like others and are not them on every disk. */
const TAKEN_APART = /[^\u{2000}-\u{2fff}\u{f900}-\u{faff}\u{2f800}-\u{2faff}]+/gu

/**
 * A path with its letters taken apart as the system takes them. Putting them together instead would make one of an
 * equals sign with a stroke over it and of ≠, which are two names.
 * @param path - a path, or a name.
 * @returns what paths of one item have in common.
 */
export function spelledApart(path: string): string {
  return path.replace(TAKEN_APART, letters => letters.normalize('NFD'))
}

/**
 * The path of something after the folder it is in, or itself, went elsewhere.
 * @param path - its path before.
 * @param from - the path of what was moved, however its letters are composed.
 * @param to - where that is now.
 * @returns its path now; the same when it was not moved along.
 */
export function movedAlong(path: string, from: string, to: string): string {
  const [parts, moved] = [path.split(SEPARATOR), from.split(SEPARATOR)]
  const isAlong = spelledApart(parts.slice(0, moved.length).join(SEPARATOR)) === spelledApart(from)
  return isAlong ? [to, ...parts.slice(moved.length)].join(SEPARATOR) : path
}

/**
 * Whether two lists are of the same paths, in any order and however their letters are composed.
 * @param first - items, none of them twice.
 * @param second - others, none of them twice.
 * @returns true when they are.
 */
export function haveSamePaths(first: readonly { readonly path: string }[], second: readonly { readonly path: string }[]): boolean {
  const paths = new Set(second.map(({ path }) => spelledApart(path)))
  return first.length === second.length && first.every(({ path }) => paths.has(spelledApart(path)))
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
