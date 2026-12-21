/** The state of a file tab, checked before the canvas hands a record to the kind. */
import { z } from 'zod'
import type { EditorTabState } from '../contract.ts'

/** An absolute path on any platform: from the root, from a drive letter, or from a network root. */
const ABSOLUTE_PATH_PATTERN = /^(?:\/|[a-z]:[/\\]|\\\\)/iu

/**
 * Whether a path names one file whatever folder the application runs in.
 * @param path - the path.
 * @returns whether it is absolute.
 */
export function isAbsolutePath(path: string): boolean {
  return ABSOLUTE_PATH_PATTERN.test(path)
}

/** A record with another key, or a path that is not absolute, is broken state; the canvas then says it cannot open it. */
export const editorStateSchema: z.ZodType<EditorTabState> = z.strictObject({
  path: z.string().refine(isAbsolutePath),
})
