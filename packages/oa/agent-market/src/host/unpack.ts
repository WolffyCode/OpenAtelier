/** Writing a directory of a stranger's repository to disk, where it may touch nothing beside itself. @module */
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { MarketError } from './failures.ts'
import type { Snapshot, TreeFile } from './git.ts'

const MOST_FILES = 20_000
const LONGEST_LINK = 4096
const FILE_MODE = 0o600
const PROGRAM_MODE = 0o700
/** Parts of a path that mean something else than their name on some system. */
const UNSAFE_PART = /^(?:|\.|\.\.|\.git)$|[\0\\:]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|[. ]$/iu

function checkPath(path: string): void {
  if (path.split('/').some(part => UNSAFE_PART.test(part))) throw new MarketError('unusable', `${path} is no path a file can have`)
}

/**
 * The path of a place as a source gives it.
 * @param path - such as `./plugins/kit`.
 * @returns it without what does not matter, empty for the top; undefined when it leads out of the repository.
 */
export function placeIn(path: string): string | undefined {
  const place = posix.normalize(path.replaceAll('\\', '/')).replace(/\/+$/u, '')
  if (place === '.' || place === '') return ''
  return place.startsWith('../') || place === '..' || posix.isAbsolute(place) ? undefined : place
}

/**
 * The files of a place.
 * @param files - those of the repository.
 * @param place - from {@link placeIn}.
 * @returns its files with their paths from there.
 */
export function filesUnder(files: readonly TreeFile[], place: string): TreeFile[] {
  if (place === '') return [...files]
  return files.filter(({ path }) => path.startsWith(`${place}/`)).map(file => ({ ...file, path: file.path.slice(place.length + 1) }))
}

/**
 * Write what a place holds. No file is run, and links come last, so none is written through.
 * @param snapshot - the commit.
 * @param place - from {@link placeIn}.
 * @param directory - an absolute directory that is not there yet.
 * @throws a {@link MarketError} when a path or link leads out of it, or there is too much.
 */
export async function unpack(snapshot: Snapshot, place: string, directory: string): Promise<void> {
  const files = filesUnder(snapshot.files, place)
  if (files.length === 0) throw new MarketError('not-found', `There is no ${place}`)
  if (files.length > MOST_FILES) throw new MarketError('too-large', `There are more than ${String(MOST_FILES)} files`)
  for (const { path } of files) checkPath(path)
  const contents = await snapshot.read(files.map(({ oid }) => oid))
  await mkdir(directory, { recursive: true, mode: PROGRAM_MODE })
  for (const { path, oid, kind } of files.filter(file => file.kind !== 'link')) {
    const target = join(directory, path)
    await mkdir(dirname(target), { recursive: true, mode: PROGRAM_MODE })
    // Two paths that differ only in case are one file on most desktops, and are refused.
    await writeFile(target, contents.get(oid) ?? '', { mode: kind === 'program' ? PROGRAM_MODE : FILE_MODE, flag: 'wx' })
  }
  for (const { path, oid } of files.filter(file => file.kind === 'link')) {
    const target = Buffer.from(contents.get(oid) ?? '').toString('utf8')
    const leadsTo = placeIn(posix.join(posix.dirname(path), target))
    if (posix.isAbsolute(target) || target.length > LONGEST_LINK || leadsTo === undefined || leadsTo === '') {
      throw new MarketError('unusable', `${path} is a link out of the directory`)
    }
    await mkdir(dirname(join(directory, path)), { recursive: true, mode: PROGRAM_MODE })
    await symlink(target, join(directory, path))
  }
}
