/**
 * Names on disk: those beside one that is taken, and how one is written.
 * @module
 */
import { lstat, readdir } from 'node:fs/promises'
import { join, parse } from 'node:path'
import { sameNameKey } from '../same-name.ts'
import { isThere } from './places.ts'

/**
 * The names to try beside a taken one, without end: `a 副本.ts`, `a 副本 2.ts`, `a 副本 3.ts`, and without a word `a 2.ts`,
 * `a 3.ts`. A folder's name has no extension, whatever dots are in it.
 * @param name - the taken name.
 * @param isFolder - whether the item is a folder.
 * @param word - the word between the name and the number.
 * @returns the names.
 */
export function* namesBeside(name: string, isFolder: boolean, word: string | undefined): Generator<string> {
  const { name: stem, ext } = isFolder ? { name, ext: '' } : parse(name)
  const marked = word === undefined ? stem : `${stem} ${word}`
  if (word !== undefined) yield `${marked}${ext}`
  for (let number = 2; ; number += 1) yield `${marked} ${String(number)}${ext}`
}

/**
 * The first of the names that nothing has in a folder.
 * @param folder - the folder's path.
 * @param names - the names in the order to try them.
 * @returns the free name.
 */
export async function firstFree(folder: string, names: Iterator<string>): Promise<string> {
  for (;;) {
    const { value } = names.next() as { readonly value: string }
    if (!await isThere(join(folder, value))) return value
  }
}

/**
 * How the name of an item is written on disk, where most Mac disks find it under other spellings too.
 * @param folder - the folder's path.
 * @param name - a name the item is found under.
 * @returns its own name; the given one when it was given another meanwhile.
 * @throws the system's error when the item is gone.
 */
export async function nameOnDisk(folder: string, name: string): Promise<string> {
  const names = await readdir(folder)
  if (names.includes(name)) return name
  const { ino, dev } = await lstat(join(folder, name))
  for (const other of names.filter(each => sameNameKey(each) === sameNameKey(name))) {
    const info = await lstat(join(folder, other))
    if (info.ino === ino && info.dev === dev) return other
  }
  return name
}
