/**
 * Whether two names are one to most Mac disks: they take names that differ in case, or in how a letter is composed, for
 * the same.
 * @module
 */

/**
 * What names that are the same have in common.
 * @param name - a name as written.
 * @returns the key to compare by.
 */
export function sameNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase()
}
