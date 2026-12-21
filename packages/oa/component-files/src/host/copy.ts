/**
 * Copying an item with all that is in it, one file at a time, so that it can tell how far it is and stop between two.
 * @module
 */
import { chmod, constants, copyFile, lstat, mkdir, readdir, readlink, symlink, utimes } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import { failure } from './failures.ts'

/** A folder being filled is only the user's until it gets its own rights. */
const FILLING_MODE = 0o700
/** On a disk that can, the copy shares the original's data until one of them changes. */
const COPY_FLAGS = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE

/** One item to copy. */
interface CopyStep {
  readonly from: string
  readonly to: string
  readonly info: Stats
}

/** Everything to copy, a folder before what is in it. */
async function stepsFrom(from: string, to: string, signal: AbortSignal): Promise<readonly CopyStep[]> {
  const steps: CopyStep[] = []
  const waiting = [{ from, to }]
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    signal.throwIfAborted()
    const { from: source, to: target } = next
    const info = await lstat(source)
    steps.push({ from: source, to: target, info })
    if (!info.isDirectory()) continue
    for (const name of await readdir(source)) waiting.push({ from: join(source, name), to: join(target, name) })
  }
  return steps
}

/** When it was last read and changed, in seconds, as a `Date` drops what is finer than a millisecond. */
function timesOf(info: Stats): readonly [number, number] {
  return [info.atimeMs / 1000, info.mtimeMs / 1000]
}

async function copyOne({ from, to, info }: CopyStep): Promise<void> {
  if (info.isDirectory()) await mkdir(to, { mode: FILLING_MODE })
  else if (info.isSymbolicLink()) await symlink(await readlink(from), to)
  else if (info.isFile()) {
    await copyFile(from, to, COPY_FLAGS)
    await utimes(to, ...timesOf(info))
  } else throw failure('file-change/unsupported', from)
}

/**
 * Copy an item. What is copied when it stops or fails is left for the caller to take away.
 * @param from - the item; a link is copied as a link, and so are those in it.
 * @param to - where the copy goes; nothing may be there.
 * @param signal - stops it before the next file.
 * @returns how many files and folders are done, after each.
 */
export async function* copyItem(
  from: string, to: string, signal: AbortSignal,
): AsyncGenerator<{ readonly done: number; readonly total: number }> {
  const steps = await stepsFrom(from, to, signal)
  for (const [index, step] of steps.entries()) {
    signal.throwIfAborted()
    await copyOne(step)
    yield { done: index + 1, total: steps.length }
  }
  // From the innermost, as filling a folder changes its time and may need the right to write in it.
  for (const { to: folder, info } of steps.toReversed()) {
    if (!info.isDirectory()) continue
    await utimes(folder, ...timesOf(info))
    await chmod(folder, info.mode)
  }
}
