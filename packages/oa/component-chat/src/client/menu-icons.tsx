/**
 * Icons the chat component puts into the shared menus (「添加到对话…」, S9 七): a conversation in the chat kind's own
 * glyph and colour, as its tabs show it, and the plus of a new one.
 * @module
 */
import { Icon } from '@openatelier/ui-brand/client/icons'
import { paletteVar } from '@openatelier/ui-brand/client/palette'

/** Menu icon key of a conversation. */
export const CONVERSATION_MENU_ICON = 'component-chat.conversation'
/** Menu icon key of 「新开一个对话」. */
export const NEW_CONVERSATION_MENU_ICON = 'component-chat.new-conversation'
/** The chat kind's look, as it registers on the canvas. */
export const CHAT_GLYPH = 'g-chat'
export const CHAT_COLOR = 'sky'

/** @returns a conversation, in the chat kind's glyph and colour. */
export function ConversationMenuIcon() {
  return <span style={{ color: paletteVar(CHAT_COLOR), display: 'inline-flex' }}><Icon name={CHAT_GLYPH} size={16} /></span>
}

/** @returns the plus of a new conversation. */
export function NewConversationMenuIcon() {
  return <Icon name='general/add' size={16} />
}
