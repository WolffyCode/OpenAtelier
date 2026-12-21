/**
 * Listing a directory of any size on this machine: its names first, then only the children asked about, a few at a time.
 */
import { watch, type Dirent, type Stats } from 'node:fs'
import { lstat, opendir, readdir, readlink, realpath, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { FsEntryFacts, FsScannedEntry } from '@deepseek-ai/dsh-fs'

/** How many children are looked at together; Node reads files on four threads by default. */
const LOOKUPS_TOGETHER = 16
/** Files the operating system writes into directories; they do not keep a directory from having one child. */
const SYSTEM_FILES: ReadonlySet<string> = new Set(['.DS_Store', '.localized', 'Thumbs.db', 'desktop.ini'])
/** How far a run of only children is followed. */
const CHAIN_LIMIT = 32
const OWNER_MAY_WRITE = 0o200
const GROUP_MAY_WRITE = 0o020
const OTHERS_MAY_WRITE = 0o002

type EntryType = FsScannedEntry['type']

function typeOf(entry: Pick<Dirent | Stats, 'isFile' | 'isDirectory'>): EntryType {
  if (entry.isDirectory()) return 'directory'
  return entry.isFile() ? 'file' : 'other'
}

/** Work through a list a few items at a time, keeping its order. */
async function mapTogether<Item, Result>(
  items: readonly Item[], signal: AbortSignal | undefined, look: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = []
  const queue = items.entries()
  const work = async (): Promise<void> => {
    for (const [index, item] of queue) {
      signal?.throwIfAborted()
      results[index] = await look(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(LOOKUPS_TOGETHER, items.length) }, work))
  return results
}

/** What a link leads to; a link that leads nowhere, or round in a circle, is neither file nor directory. */
async function linkedType(path: string): Promise<EntryType> {
  // Whatever keeps the target from being read, the link itself is there and is told as `other`.
  const target = await stat(path).catch(() => undefined)
  return target === undefined ? 'other' : typeOf(target)
}

/**
 * Name a directory's children with what each is.
 * @param directory - the directory's real path.
 * @param signal - aborts the scan.
 * @returns the children in the order the system gives them.
 */
export async function scanDirectory(directory: string, signal?: AbortSignal): Promise<readonly FsScannedEntry[]> {
  signal?.throwIfAborted()
  const entries = await readdir(directory, { withFileTypes: true })
  signal?.throwIfAborted()
  const links = entries.filter(entry => entry.isSymbolicLink())
  const linkTypes = await mapTogether(links, signal, link => linkedType(join(directory, link.name)))
  const typeOfLink = new Map(links.map((link, index) => [link.name, linkTypes[index]]))
  return entries.map(entry => ({ name: entry.name, type: typeOfLink.get(entry.name) ?? typeOf(entry) }))
}

/** The only child of a directory when that is a directory itself. */
async function onlyDirectoryIn(directory: string): Promise<string | undefined> {
  // A directory that cannot be read has no child to tell of; opening it says why.
  const handle = await opendir(directory, { bufferSize: 4 }).catch(() => undefined)
  if (handle === undefined) return undefined
  let only: Dirent | undefined
  for await (const entry of handle) {
    if (SYSTEM_FILES.has(entry.name)) continue
    // Leaving the loop closes the handle.
    if (only !== undefined) return undefined
    only = entry
  }
  return only?.isDirectory() === true ? only.name : undefined
}

async function onlyDirectoriesUnder(directory: string): Promise<string[]> {
  const names: string[] = []
  let path = directory
  while (names.length < CHAIN_LIMIT) {
    const name = await onlyDirectoryIn(path)
    if (name === undefined) break
    names.push(name)
    path = join(path, name)
  }
  return names
}

/**
 * Whether this process may write what has these permissions, by its mode alone. An access list or a read-only disk can
 * still refuse the write, which then fails with its own reason.
 */
function isWritable(info: Stats): boolean {
  const userId = process.getuid?.()
  if (userId === undefined || userId === 0) return true
  if (info.uid === userId) return (info.mode & OWNER_MAY_WRITE) !== 0
  const isInGroup = info.gid === process.getgid?.() || process.getgroups?.().includes(info.gid) === true
  return (info.mode & (isInGroup ? GROUP_MAY_WRITE : OTHERS_MAY_WRITE)) !== 0
}

async function linkFacts(path: string, directory: string): Promise<Pick<FsEntryFacts, 'type' | 'link'>> {
  const [target, type] = await Promise.all([readlink(path), linkedType(path)])
  if (type !== 'directory') return { type, link: { target } }
  const way = relative(await realpath(path), directory)
  // The directory listed is the linked one, or somewhere below it.
  const isLoop = way === '' || (way !== '..' && !way.startsWith(`..${sep}`))
  return { type, link: isLoop ? { target, isLoop } : { target } }
}

async function factsOf(directory: string, name: string): Promise<FsEntryFacts | undefined> {
  const path = join(directory, name)
  // Gone since the directory was scanned.
  const info = await lstat(path).catch(() => undefined)
  if (info === undefined) return undefined
  const isReadOnly = isWritable(info) ? {} : { isReadOnly: true } as const
  if (info.isSymbolicLink()) {
    const facts = await linkFacts(path, directory).catch(() => undefined)
    return facts === undefined ? undefined : { name, modifiedMs: info.mtimeMs, ...facts }
  }
  const type = typeOf(info)
  if (type !== 'directory') return { name, type, modifiedMs: info.mtimeMs, ...type === 'file' ? { size: info.size } : {}, ...isReadOnly }
  const onlyDirectories = await onlyDirectoriesUnder(path)
  return { name, type, modifiedMs: info.mtimeMs, ...isReadOnly, ...onlyDirectories.length === 0 ? {} : { onlyDirectories } }
}

/**
 * Look at some of a directory's children.
 * @param directory - the directory's real path.
 * @param names - the children's names.
 * @param signal - aborts the lookup.
 * @returns what is known of each that is still there, in the order given.
 */
export async function describeChildren(
  directory: string, names: readonly string[], signal?: AbortSignal,
): Promise<readonly FsEntryFacts[]> {
  const facts = await mapTogether(names, signal, name => factsOf(directory, name))
  return facts.filter(fact => fact !== undefined)
}

/**
 * Watch a directory's direct children through the system's own directory watch. It is in place at once, however many
 * children there are, where a watch of every child takes a second for ten thousand of them.
 * @param directory - the directory's real path.
 * @param changed - called after each change, or with why watching ended.
 * @returns the way to stop.
 */
export function watchDirectory(directory: string, changed: (error?: Error) => void): () => void {
  const watcher = watch(directory, { persistent: false }, () => { changed() })
  watcher.on('error', changed)
  return () => { watcher.close() }
}
