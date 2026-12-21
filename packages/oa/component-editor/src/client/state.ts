/** The state of a file tab, checked before the canvas hands a record to the kind. */
import { isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { z } from 'zod'
import type { EditorTabState } from '../contract.ts'

/** A record with another key, or a path that is not absolute, is broken state; the canvas then says it cannot open it. */
export const editorStateSchema: z.ZodType<EditorTabState> = z.strictObject({
  path: z.string().refine(isAbsoluteWorkspacePath),
})
