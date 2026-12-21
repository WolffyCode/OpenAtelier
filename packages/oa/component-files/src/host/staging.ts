/**
 * Where a copy is put together until it is whole: a folder of its own beside where it goes, on the same disk, which trees
 * leave out of sight.
 * @module
 */
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { COPYING_FOLDER } from '../copying-folder.ts'
import { failure, systemCodeOf } from './failures.ts'
import { absentWhenMissing } from './places.ts'

const OWNER_ONLY = 0o700
/** What {@link withFileLock} adds to the name it locks. */
const LOCK = '.lock'

/** A place for one copy. */
export interface StagingPlace {
  /** Where to put it together; nothing is there. */
  readonly path: string
  /** Take away what is left of it. */
  readonly clear: () => Promise<void>
}

/** For `catch` on taking a folder away: one that has something in it, or is gone already, is left. */
export function leaveWhenUsed(error: unknown): void {
  const code = systemCodeOf(error)
  if (code !== 'ENOTEMPTY' && code !== 'EEXIST') absentWhenMissing(error)
}

/**
 * The folder that holds them. A folder from elsewhere may come with a link, or a file, of that name, and nothing may be
 * written where such a link leads.
 */
async function stagingFolder(folder: string): Promise<string> {
  const staging = join(folder, COPYING_FOLDER)
  await mkdir(staging, { mode: OWNER_ONLY }).catch((error: unknown) => {
    if (systemCodeOf(error) !== 'EEXIST') throw error
  })
  const info = await lstat(staging)
  const userId = process.getuid?.()
  const isOthers = userId !== undefined && info.uid !== userId
  if (!info.isDirectory() || isOthers) throw failure('file-change/outside', staging)
  return staging
}

/** Take away the copies that were cut off with the application that made them: nobody holds their locks any more. */
async function sweep(staging: string): Promise<void> {
  for (const name of await readdir(staging)) {
    if (!name.endsWith(LOCK)) continue
    const left = join(staging, name.slice(0, -LOCK.length))
    await withFileLock(left, () => rm(left, { recursive: true, force: true }), { waitMs: 0 }).catch((error: unknown) => {
      if (systemCodeOf(error) !== 'FILE_LOCK_TIMEOUT') throw error
    })
  }
}

/**
 * Make a place in a folder for what is not whole yet, and take away what the application left there when it was cut off.
 * @param folder - the real path of the folder the copy goes into.
 * @returns the place, which is this process's until it is cleared.
 * @throws `file-change/outside` when something else has the name of the folder for it.
 */
export async function stagingPlace(folder: string): Promise<StagingPlace> {
  const staging = await stagingFolder(folder)
  await sweep(staging)
  const path = join(staging, randomUUID())
  const held = Promise.withResolvers<undefined>()
  const done = Promise.withResolvers<undefined>()
  const holding = withFileLock(path, async () => {
    held.resolve(undefined)
    await done.promise
    await rm(path, { recursive: true, force: true })
  }, { recordsStart: true })
  await Promise.race([held.promise, holding])
  return {
    path,
    clear: async () => {
      done.resolve(undefined)
      await holding
      // Another copy may still be in it; the last one takes it away.
      await rmdir(staging).catch(leaveWhenUsed)
    },
  }
}
