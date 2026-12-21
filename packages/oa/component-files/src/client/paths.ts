/**
 * Absolute paths of a tree's entries, as the disk writes them.
 * @module
 */

const SEPARATOR = '/'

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
