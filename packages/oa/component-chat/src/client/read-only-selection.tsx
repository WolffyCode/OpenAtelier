/**
 * In a conversation whose tab is read-only, selecting text offers nothing (过目单 157): 「引用文本」 would put the text
 * into the composer the card's strip stands in for, out of sight. The selection is taken before the quote's own
 * interaction, ahead in DSH's offer order, and its surface draws nothing; selecting and copying go on as ever, opening
 * never preventing the browser's default. The menu gesture is left to the others.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationInteractionRegistry } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReadOnlySessionIds } from './read-only-sessions.ts'

/** The interaction's id, which also keys its surface in `conversation.chat.text-interaction`. */
export const READ_ONLY_SELECTION = 'oa.read-only'

/** Ahead of the interactions registered at DSH's default (0), the quote's among them. */
const SELECTION_PRIORITY = -1

function NothingOffered() {
  return null
}

/**
 * Take every text selection in a read-only conversation, so nothing is offered on it.
 * @param interactions - the conversations' text interactions.
 * @param readOnly - the read-only conversations.
 * @returns the disposer.
 */
export function holdReadOnlySelections(
  interactions: Pick<ConversationInteractionRegistry, 'register'>, readOnly: HostObservable<ReadOnlySessionIds>,
): () => void {
  return interactions.register({
    id: READ_ONLY_SELECTION,
    priority: SELECTION_PRIORITY,
    onInteraction(request) {
      if (request.trigger === 'selection' && readOnly.getSnapshot().has(request.sessionId)) request.open()
    },
  })
}

/**
 * The surface of a held selection: nothing.
 * @param ctx - the plugin's context: the slots.
 * @returns the disposer.
 */
export function registerNothingOffered(ctx: Context): () => void {
  return ctx.slots.register({ name: 'conversation.chat.text-interaction', key: READ_ONLY_SELECTION }, NothingOffered)
}
