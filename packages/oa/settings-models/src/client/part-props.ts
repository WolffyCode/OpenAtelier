/** What every part of the pages is given. @module */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelsModel, ModelsView } from './models-model.ts'

/** The copy of these pages. */
export type Words = TranslateNS<'oaModels'>

/** The view, the model that takes what the user does, and the copy. */
export interface PartProps {
  readonly view: ModelsView
  readonly model: ModelsModel
  readonly t: Words
  /** Open a terminal with a sign-in line at its prompt, for the user to submit. */
  readonly signIn: (line: string) => void
}
