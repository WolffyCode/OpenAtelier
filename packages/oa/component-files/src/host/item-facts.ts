/**
 * What is told of one item: what it is, how large, and when it was changed, and how much is in a folder.
 * @module
 */
import { constants } from 'node:fs'
import { access, lstat, opendir, readlink, stat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import type { FolderSize, ItemFacts, TreePlace } from '../types.ts'
import { failureOf } from './failures.ts'
import { pathOf } from './places.ts'

/** How often it is told how far counting is. */
const TOLD_EVERY_MS = 200

function kindOf(info: Stats): ItemFacts['kind'] {
  if (info.isSymbolicLink()) return 'link'
  if (info.isDirectory()) return 'folder'
  return info.isFile() ? 'file' : 'other'
}

/** For a question whose failure is the answer no. */
function saysNo(error: unknown): false {
  void error
  return false
}

/**
 * Tell of one item; a link is told of as itself.
 * @param place - the item, or a tree's directory.
 * @returns what it is.
 * @throws `file-change/not-found`, `file-change/no-permission`.
 */
export async function factsOf(place: TreePlace): Promise<ItemFacts> {
  const path = pathOf(place)
  try {
    const info = await lstat(path)
    const kind = kindOf(info)
    const facts: ItemFacts = {
      kind, modifiedMs: info.mtimeMs, createdMs: info.birthtimeMs, ...kind === 'folder' || kind === 'link' ? {} : { size: info.size },
    }
    if (kind === 'link') {
      const isThere = await stat(path).then(() => true, saysNo)
      return { ...facts, target: await readlink(path), ...isThere ? {} : { isBroken: true } }
    }
    const isWritable = await access(path, constants.W_OK).then(() => true, saysNo)
    return isWritable ? facts : { ...facts, isReadOnly: true }
  } catch (error) {
    throw failureOf(error, path)
  }
}

/**
 * Count what is in a folder. Links are counted as themselves, and a folder that may not be read as empty.
 * @param place - the folder.
 * @param signal - ends the counting.
 * @returns how much there is so far, now and then, and at last in all.
 */
export async function* sizeOf(place: TreePlace, signal: AbortSignal): AsyncGenerator<FolderSize> {
  const waiting = [pathOf(place)]
  let files = 0
  let bytes = 0
  let toldAt = performance.now()
  for (let folder = waiting.pop(); folder !== undefined; folder = waiting.pop()) {
    const entries = await opendir(folder).catch(saysNo)
    if (entries === false) continue
    for await (const entry of entries) {
      if (signal.aborted) return
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        waiting.push(path)
        continue
      }
      const info = await lstat(path).catch(saysNo)
      files += 1
      bytes += info === false ? 0 : info.size
      if (performance.now() - toldAt < TOLD_EVERY_MS) continue
      toldAt = performance.now()
      yield { files, bytes, isDone: false }
    }
  }
  yield { files, bytes, isDone: true }
}
