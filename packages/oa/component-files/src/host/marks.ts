/**
 * Which item is at a path, whatever it is called. A name says little on a disk that takes names in another case, or
 * composed of other letters, for the same; the disk and the item's number on it do not change with the name.
 *
 * A mark is what a change leaves with the browser, for undoing to tell the item the change left from another in its
 * place.
 * @module
 */
import { createHash } from 'node:crypto'
import { lstat, readdir, readlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ItemMark } from '../types.ts'
import { failure } from './failures.ts'

/**
 * What a mark holds an item to: `item` that it is the same one, which may have been written in; `content` that nothing in
 * it changed either, for a change that would take the user's later work with it.
 */
export type MarkKind = 'item' | 'content'

const KIND_END = ':'
/** The Finder writes it into a folder that is only looked at. */
const NOT_CONTENT: ReadonlySet<string> = new Set(['.DS_Store'])

async function lookAt(path: string): Promise<{ readonly id: string; readonly isFolder: boolean; readonly content: string }> {
  const info = await lstat(path, { bigint: true })
  // Moving a link makes it anew, so it is known by where it leads.
  if (info.isSymbolicLink()) {
    const lead = `link ${await readlink(path)}`
    return { id: lead, isFolder: false, content: lead }
  }
  const isFolder = info.isDirectory()
  return { id: `${String(info.dev)} ${String(info.ino)}`, isFolder, content: isFolder ? 'folder' : `${String(info.size)} ${String(info.mtimeNs)}` }
}

/**
 * Mark an item.
 * @param path - where it is; a link is marked itself.
 * @param kind - what the mark holds it to.
 * @returns the mark.
 */
export async function markOf(path: string, kind: MarkKind): Promise<ItemMark> {
  const { id, isFolder, content } = await lookAt(path)
  const hash = createHash('sha256').update(id)
  if (kind === 'content') hash.update(`\0${content}`)
  const waiting = kind === 'content' && isFolder ? [''] : []
  for (let folder = waiting.pop(); folder !== undefined; folder = waiting.pop()) {
    for (const name of (await readdir(join(path, folder))).toSorted()) {
      if (NOT_CONTENT.has(name)) continue
      const inside = join(folder, name)
      const seen = await lookAt(join(path, inside))
      hash.update(`\0${inside}\0${seen.content}`)
      if (seen.isFolder) waiting.push(inside)
    }
  }
  return `${kind}${KIND_END}${hash.digest('base64url')}`
}

/**
 * Refuse to go on with another item than the one a change left.
 * @param path - where the item should be.
 * @param mark - what the change left; without one any item will do.
 * @throws `file-change/changed-since` when it is another, or was written in and the mark is of its content.
 */
export async function assertMarked(path: string, mark: ItemMark | undefined): Promise<void> {
  if (mark === undefined) return
  const kind: MarkKind = mark.startsWith(`content${KIND_END}`) ? 'content' : 'item'
  if (await markOf(path, kind) !== mark) throw failure('file-change/changed-since', path)
}

async function idOf(path: string): Promise<string> {
  const { dev, ino } = await lstat(path, { bigint: true })
  return `${String(dev)} ${String(ino)}`
}

/**
 * A place and every folder that holds it, for {@link isAmong}.
 * @param path - a real path that is there.
 * @returns which items they are.
 */
export async function placeAndHolders(path: string): Promise<ReadonlySet<string>> {
  const ids = new Set<string>()
  for (let at = path; ; at = dirname(at)) {
    ids.add(await idOf(at))
    if (dirname(at) === at) return ids
  }
}

/**
 * Whether an item is one of some places, under any spelling of its name.
 * @param path - the item; a link is asked about itself, and is never one of them.
 * @param places - from {@link placeAndHolders}.
 * @returns true when it is.
 */
export async function isAmong(path: string, places: ReadonlySet<string>): Promise<boolean> {
  return places.has(await idOf(path))
}
