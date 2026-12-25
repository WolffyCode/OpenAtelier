/** What one card's composer view needs from the card that shows it. */
import { createContext } from 'react'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { RenderFactorySlot } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CliStep, ComposerRegistry } from '@openatelier/chat-composer-model'

/** The card's share: the plugin's composer models, the Session it shows, and its tab's surface instance. */
export interface ComposerHost {
  readonly openReference: (ref: string) => void
  readonly home?: string | undefined
  readonly renderFactorySlot: RenderFactorySlot
  readonly composers: ComposerRegistry
  readonly binding: SessionBinding
  /** The tab's component id, the composer's surface instance; one Session in two cards has one per card. */
  readonly instance: string
  /** Does the step that gets a CLI going, from this card. */
  readonly takeStep: (step: CliStep) => void
  /**
   * The user gave a directory and the Host is making it a project: the change of directory has begun.
   * @param registered - resolves once the project was picked, or could not be made.
   * @returns whether it still counts: false when it was refused or took too long, and a pick that comes yet is to be ignored.
   */
  readonly directoryGiven: (registered: Promise<void>) => Promise<boolean>
  /**
   * The project is made: go on with the change that {@link directoryGiven} began.
   * @param pick - picks the project.
   */
  readonly directoryRegistered: (pick: () => void) => void
}

/**
 * Provided by the embedded panel around the whole conversation content, so the composer view rendered deep in DSH's
 * slots finds its card. Absent outside an embedded card.
 */
export const ComposerHostContext = createContext<ComposerHost | undefined>(undefined)
