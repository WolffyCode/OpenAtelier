/**
 * Giving an item another name or folder on the same disk without ever taking the place of one that is there. Node's
 * rename replaces a file that is in the way, so a file gets its second name, which fails then, before it loses the first.
 * @module
 */
import { link, lstat, readlink, rename, symlink, unlink } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { failure, systemCodeOf } from './failures.ts'
import { isThere } from './places.ts'

/** The disk, or the item, cannot have a second name. */
const NO_SECOND_NAME: ReadonlySet<unknown> = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK'])

/**
 * Whether two paths are one item under names that differ only in case or in how their letters are composed, which most
 * Mac disks take for the same name.
 */
async function isSameItemRespelled(from: string, to: string): Promise<boolean> {
  const spelled = (path: string): string => basename(path).normalize('NFC').toLowerCase()
  if (dirname(from) !== dirname(to) || spelled(from) !== spelled(to)) return false
  const [first, second] = await Promise.all([lstat(from), lstat(to).catch(() => undefined)])
  return first.ino === second?.ino && first.dev === second.dev
}

async function takeFirstNameAway(from: string, to: string): Promise<void> {
  try {
    await unlink(from)
  } catch (error) {
    await unlink(to)
    throw error
  }
}

/** Without a way to refuse at the moment of the rename, it is asked just before. */
async function renameWhenFree(from: string, to: string): Promise<void> {
  if (await isThere(to)) throw failure('file-change/name-taken', to)
  await rename(from, to)
}

/**
 * Move an item on one disk.
 * @param from - the item's path; a link moves as a link.
 * @param to - its new path, in a folder that is there.
 * @throws the system's error, with `EEXIST` or `file-change/name-taken` when something is at `to`, and `EXDEV` when it is
 *   on another disk; the item is at `from` as before then.
 */
export async function putInPlace(from: string, to: string): Promise<void> {
  if (await isSameItemRespelled(from, to)) {
    await rename(from, to)
    return
  }
  const item = await lstat(from)
  if (item.isSymbolicLink()) {
    await symlink(await readlink(from), to)
    await takeFirstNameAway(from, to)
    return
  }
  // A rename onto a folder with anything in it, or onto a file, fails by itself.
  if (!item.isFile()) {
    await renameWhenFree(from, to)
    return
  }
  try {
    await link(from, to)
  } catch (error) {
    if (!NO_SECOND_NAME.has(systemCodeOf(error))) throw error
    await renameWhenFree(from, to)
    return
  }
  await takeFirstNameAway(from, to)
}
