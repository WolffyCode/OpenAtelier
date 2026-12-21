/**
 * Copying an item with all that is in it, telling how far it is, so that it can be stopped on the way.
 * @module
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, constants, copyFile, lstat, mkdir, readdir, readlink, symlink, utimes } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import type { FileChangeErrorCode } from '../types.ts'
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

/** How far a copy is. */
export interface CopyProgress {
  readonly done: number
  readonly total: number
}

/** Everything to copy, a folder before what is in it. */
async function stepsFrom(from: string, to: string, signal: AbortSignal): Promise<readonly CopyStep[]> {
  const steps: CopyStep[] = []
  const waiting = [{ from, to }]
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    signal.throwIfAborted()
    const { from: source, to: target } = next
    const info = await lstat(source)
    if (!info.isDirectory() && !info.isSymbolicLink() && !info.isFile()) throw failure('file-change/unsupported', source)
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
  else {
    await copyFile(from, to, COPY_FLAGS)
    await utimes(to, ...timesOf(info))
  }
}

/** Copy with Node's own calls, which keep times and rights. */
async function* copyWithNode(steps: readonly CopyStep[], signal: AbortSignal): AsyncGenerator<CopyProgress> {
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

const MAC_COPY = '/bin/cp'
/** Shares the data where the disk can, goes into folders, takes links as links, keeps times, rights and tags, names each. */
const MAC_COPY_OPTIONS = '-cRPpv'
const MAC_CHANGE_FLAGS = '/usr/bin/chflags'
const MAC_CHANGE_RIGHTS = '/bin/chmod'
const NEW_LINE = 0x0a
const CODE_OF_COPY_ERROR: readonly (readonly [string, FileChangeErrorCode])[] = [
  ['No space left on device', 'file-change/disk-full'],
  ['Disc quota exceeded', 'file-change/disk-full'],
  ['Permission denied', 'file-change/no-permission'],
  ['Operation not permitted', 'file-change/no-permission'],
  ['No such file or directory', 'file-change/not-found'],
]

async function runQuietly(program: string, args: readonly string[]): Promise<void> {
  await once(spawn(program, args, { stdio: 'ignore' }), 'close')
}

/** Copy with the Mac's own program: Node's calls lose the Finder's tags and comments, and never share the data. */
async function* copyWithMac({ from, to }: CopyStep, total: number, signal: AbortSignal): AsyncGenerator<CopyProgress> {
  const copying = spawn(MAC_COPY, [MAC_COPY_OPTIONS, '--', from, to], { stdio: ['ignore', 'pipe', 'pipe'], env: { LC_ALL: 'C' } })
  const closed = once(copying, 'close') as Promise<[number | null]>
  const stop = (): void => { copying.kill() }
  signal.addEventListener('abort', stop, { once: true })
  let complaint = ''
  let isWhole = false
  copying.stderr.setEncoding('utf8').on('data', (text: string) => { complaint += text })
  try {
    let done = 0
    for await (const chunk of copying.stdout as AsyncIterable<Buffer>) {
      for (const byte of chunk) if (byte === NEW_LINE) done += 1
      yield { done: Math.min(done, total), total }
    }
    const [exitCode] = await closed
    signal.throwIfAborted()
    isWhole = exitCode === 0
    if (isWhole) return
    const [, code = 'file-change/failed'] = CODE_OF_COPY_ERROR.find(([words]) => complaint.includes(words)) ?? []
    throw failure(code, from, complaint)
  } finally {
    signal.removeEventListener('abort', stop)
    // Whoever takes the unfinished copy away must not meet the program still writing it.
    stop()
    await closed
    // A locked original makes a locked copy, which could neither be put in its place nor taken away.
    await runQuietly(MAC_CHANGE_FLAGS, ['-RP', 'nouchg', to])
    // What is in a folder that may only be read can be taken away once it may be written.
    if (!isWhole) await runQuietly(MAC_CHANGE_RIGHTS, ['-RP', 'u+rwX', to])
  }
}

/**
 * Copy an item. What is copied when it stops or fails is left for the caller to take away.
 * @param from - the item; a link is copied as a link, and so are those in it.
 * @param to - where the copy goes; nothing may be there.
 * @param signal - stops it.
 * @param platform - the system, whose own way of copying keeps the most.
 * @returns how many files and folders are done, now and then.
 */
export async function* copyItem(
  from: string, to: string, signal: AbortSignal, platform: NodeJS.Platform = process.platform,
): AsyncGenerator<CopyProgress> {
  const steps = await stepsFrom(from, to, signal)
  const [first] = steps
  if (platform === 'darwin' && first !== undefined) yield* copyWithMac(first, steps.length, signal)
  else yield* copyWithNode(steps, signal)
}
