/**
 * The computer's trash. The Mac's is asked through the system's own script runner, which needs no leave to control the
 * Finder; items it takes can be put back from the Finder too. A folder can stand for it where the real one must not be
 * touched, as in every test.
 * @module
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { FileChangeErrorCode } from '../types.ts'
import { failureOf } from './failures.ts'
import { putInPlace } from './put-in-place.ts'

/** Where one item went, or why it did not. */
export type TrashedItem = { readonly path: string } | { readonly code: FileChangeErrorCode }

/**
 * Moves items to the trash.
 * @param paths - absolute paths; a link goes itself.
 * @returns what became of each, in their order.
 */
export type MoveToTrash = (paths: readonly string[]) => Promise<readonly TrashedItem[]>

const SCRIPT_RUNNER = '/usr/bin/osascript'
/** Prints a line per item as soon as it is done: its path in the trash, or the system's error number. */
const TRASH_SCRIPT = `
ObjC.import('Foundation');
function say(answer) {
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(
    $(JSON.stringify(answer) + '\\n').dataUsingEncoding($.NSUTF8StringEncoding));
}
function run(paths) {
  for (const path of paths) {
    const error = $();
    const trashed = $();
    const isDone = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(
      $.NSURL.fileURLWithPath(path), trashed, error);
    say(isDone ? { path: trashed.path.js } : { error: Number(error.code) });
  }
}`
/** How many items one call takes, well within what a command line holds. */
const ITEMS_AT_ONCE = 20
const SCRIPT_TIMEOUT_MS = 60_000
/** NSFileNoSuchFileError, NSFileReadNoSuchFileError, NSFileReadNoPermissionError, NSFileWriteNoPermissionError. */
const CODE_OF_COCOA_ERROR: ReadonlyMap<unknown, FileChangeErrorCode> = new Map([
  [4, 'file-change/not-found'], [260, 'file-change/not-found'],
  [257, 'file-change/no-permission'], [513, 'file-change/no-permission'],
])

function readAnswer(line: string): TrashedItem {
  const { path, error } = JSON.parse(line) as { readonly path?: unknown; readonly error?: unknown }
  return typeof path === 'string' ? { path } : { code: CODE_OF_COCOA_ERROR.get(error) ?? 'file-change/failed' }
}

/** What a program printed, and why it did not come to its end. */
export interface ProgramRun {
  readonly printed: string
  readonly failure?: unknown
}

/** Runs a program. @param file - the program. @param args - its arguments. @returns what came of it. */
export type RunProgram = (file: string, args: readonly string[]) => Promise<ProgramRun>

const runProgram: RunProgram = (file, args) => new Promise((resolve) => {
  execFile(file, [...args], { timeout: SCRIPT_TIMEOUT_MS }, (error, printed) => {
    resolve({ printed, ...error === null ? {} : { failure: error } })
  })
})

/** Takes nothing, for a computer without a trash the application can use. @param paths - what stays. @returns that it stayed. */
export const noTrash: MoveToTrash = paths => Promise.resolve(paths.map(() => ({ code: 'file-change/trash-unavailable' })))

/**
 * The trash of this computer.
 * @param platform - the system; only the Mac's trash is known so far.
 * @param report - tells the Host's log that the runner failed or was too slow; what it did until then counts.
 * @param run - runs the system's script runner.
 * @returns the function that moves items there.
 */
export function systemTrash(platform: NodeJS.Platform, report: (error: unknown) => void, run: RunProgram = runProgram): MoveToTrash {
  if (platform !== 'darwin') return noTrash
  return async (paths) => {
    const moved: TrashedItem[] = []
    for (let from = 0; from < paths.length; from += ITEMS_AT_ONCE) {
      const batch = paths.slice(from, from + ITEMS_AT_ONCE)
      const { printed, failure } = await run(SCRIPT_RUNNER, ['-l', 'JavaScript', '-e', TRASH_SCRIPT, ...batch])
      if (failure !== undefined) report(failure)
      // The last line may be cut short.
      const answers = printed.split('\n').slice(0, -1).map(readAnswer)
      moved.push(...batch.map((_, index): TrashedItem => answers[index] ?? { code: 'file-change/failed' }))
    }
    return moved
  }
}

/**
 * A folder in place of the trash, on the same disk as what goes there.
 * @param folder - its absolute path; made when it is not there.
 * @returns the function that moves items there.
 */
export function folderTrash(folder: string): MoveToTrash {
  const moveOne = async (path: string): Promise<TrashedItem> => {
    const own = join(folder, randomUUID())
    try {
      await mkdir(own, { recursive: true })
      const trashed = join(own, basename(path))
      await putInPlace(path, trashed)
      return { path: trashed }
    } catch (error) {
      return { code: failureOf(error, path).code }
    }
  }
  return paths => Promise.all(paths.map(moveOne))
}
