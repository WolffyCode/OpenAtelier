/**
 * The failures of a file change on their way to the browser, and what the system's own errors become.
 * @module
 */
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { FileChangeErrorCode, TrashReceipt } from '../types.ts'

const CODE_PREFIX = 'file-change/'

const CODE_OF_SYSTEM_ERROR: ReadonlyMap<unknown, FileChangeErrorCode> = new Map([
  ['ENOENT', 'file-change/not-found'],
  // A name on the way is a file, so nothing can be there.
  ['ENOTDIR', 'file-change/not-found'],
  ['ELOOP', 'file-change/not-found'],
  ['EACCES', 'file-change/no-permission'],
  ['EPERM', 'file-change/no-permission'],
  ['EROFS', 'file-change/no-permission'],
  ['EEXIST', 'file-change/name-taken'],
  ['ENOTEMPTY', 'file-change/name-taken'],
  ['ENAMETOOLONG', 'file-change/invalid-name'],
  ['EILSEQ', 'file-change/invalid-name'],
  ['EINVAL', 'file-change/invalid-name'],
  ['ENOSPC', 'file-change/disk-full'],
  ['EDQUOT', 'file-change/disk-full'],
])

/**
 * The system's code of an error, as in `ENOENT`.
 * @param error - what was thrown.
 * @returns the code; undefined when it is no system error.
 */
export function systemCodeOf(error: unknown): unknown {
  return error instanceof Error ? Reflect.get(error, 'code') : undefined
}

/**
 * A failure the browser is told of.
 * @param code - why.
 * @param path - what it is about.
 * @param cause - the error behind it, for the Host's log.
 * @param replaced - what is in the trash now though nothing took its place.
 * @returns the error to throw.
 */
export function failure(
  code: FileChangeErrorCode, path: string, cause?: unknown, replaced?: TrashReceipt,
): RemoteError<FileChangeErrorCode> {
  const details = { path, ...replaced === undefined ? {} : { replaced } }
  return new RemoteError(code, `${code}: ${path}`, details, cause === undefined ? undefined : { cause })
}

/**
 * Turn whatever was thrown into a failure the browser can tell apart.
 * @param error - what was thrown.
 * @param path - what was being done when it was.
 * @returns the error itself when it is one of these failures already.
 */
export function failureOf(error: unknown, path: string): RemoteError<FileChangeErrorCode> {
  if (isFailure(error)) return error
  return failure(CODE_OF_SYSTEM_ERROR.get(systemCodeOf(error)) ?? 'file-change/failed', path, error)
}

/**
 * Whether an error is one {@link failure} made.
 * @param error - what was thrown.
 * @returns true for a file change failure.
 */
export function isFailure(error: unknown): error is RemoteError<FileChangeErrorCode> {
  return error instanceof RemoteError && String(error.code).startsWith(CODE_PREFIX)
}
