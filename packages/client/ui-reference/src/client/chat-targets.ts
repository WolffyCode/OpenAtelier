/**
 * Where a file reference goes when another surface knows the conversations better (`ctx.referenceChatTargets`). The
 * file menu's 「Add to chat」 puts the file into the draft of the Session the file belongs to; a surface that shows
 * several conversations at once registers a chooser, and the item becomes 「Add to chat…」 with one choice per
 * conversation it offers.
 * @module
 */
import type { ContextMenuIcon, MenuActionView } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { REFERENCE_CHAT_CHOOSER_ALREADY_EXISTS } from './error-codes.ts'

/** One conversation a reference can go into, as the chooser names it. */
export interface ReferenceChatChoice {
  readonly id: string
  readonly label: string
  /** It is no conversation yet: choosing it starts one. */
  readonly isNew?: boolean | undefined
  readonly icon?: ContextMenuIcon | undefined
  /** Start a new group with this choice (the last one, 「a new conversation」, usually). */
  readonly separatorBefore?: boolean | undefined
  /** The title of the choices this one starts, such as which file goes where (the first choice, usually). */
  readonly headingBefore?: MenuActionView['headingBefore'] | undefined
  /** It cannot take a reference now; it stays listed. */
  readonly disabled?: boolean | undefined
  /** Why it cannot take a reference now, written on its right. */
  readonly disabledReason?: string | undefined
  /** A short word on its right, such as that it took a file last; with `noteStyle: 'tag'` drawn as a small tag. */
  readonly note?: string | undefined
  readonly noteStyle?: 'tag' | undefined
  /**
   * Put the references into this conversation's draft, unsent, and hand it the keyboard.
   * @param references - the captured file, as a reference chip.
   * @returns settles when it is in; rejects when the draft would not take it.
   */
  add(references: readonly ReferenceInsert[]): Promise<void>
}

/** The file a chooser is asked about. */
export interface ReferenceChatFile {
  /** Its name as the menu shows it. */
  readonly label: string
}

/** The surface that decides where a reference goes. */
export interface ReferenceChatChooser {
  /** The icon of 「Add to chat…」 while this chooser decides, such as the surface's own conversation icon. */
  readonly icon?: ContextMenuIcon | undefined
  /**
   * The conversations a file of this Session can go into.
   * @param origin - the Session the file belongs to; undefined for a file of none, such as one of a file tree.
   * @param signal - aborted when the menu goes away.
   * @param file - the file being added.
   * @param targetId - the exact drop target, before grouping choices for a menu.
   * @returns the choices in order; undefined leaves the item adding to the file's own Session.
   */
  choices(
    origin: SessionId | undefined, signal: AbortSignal, file: ReferenceChatFile, targetId?: string,
  ): Promise<readonly ReferenceChatChoice[] | undefined>
}

/** `ctx.referenceChatTargets`: holds the one chooser, if any. */
export class ReferenceChatTargets {
  private chooser: ReferenceChatChooser | undefined

  /**
   * Decide where file references go from now on.
   * @param chooser - the only chooser; a second registration throws.
   * @returns the disposer of this registration.
   */
  register(chooser: ReferenceChatChooser): () => void {
    if (this.chooser !== undefined) {
      throw new HarnessError('referenceChatTargets: a chooser is already registered', REFERENCE_CHAT_CHOOSER_ALREADY_EXISTS)
    }
    this.chooser = chooser
    return () => {
      if (this.chooser === chooser) this.chooser = undefined
    }
  }

  /** The chooser registered now. */
  get current(): ReferenceChatChooser | undefined {
    return this.chooser
  }
}
