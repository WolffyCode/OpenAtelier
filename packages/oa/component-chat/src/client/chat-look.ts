/**
 * How the chat kind looks wherever it is drawn: its glyph and colour on the canvas, and the icons its rows take in the
 * shared menus (「添加到对话…」, S9 七): a conversation in the kind's own glyph and colour, as its tabs show it, drawn by
 * the canvas's kind renderer, and the plus of a new one by the brand's icon table.
 * @module
 */
import { KIND_MENU_ICON } from '@openatelier/canvas/client/contract'
import { NAMED_MENU_ICON } from '@openatelier/ui-brand/client/icons'
import { CHAT_KIND } from '../contract.ts'

/** The chat kind's look, as it registers on the canvas. */
export const CHAT_GLYPH = 'g-chat'
export const CHAT_COLOR = 'sky'

/** Menu icon of a conversation. */
export const CONVERSATION_MENU_ICON = { key: KIND_MENU_ICON, value: CHAT_KIND }
/** Menu icon of 「新开一个对话」. */
export const NEW_CONVERSATION_MENU_ICON = { key: NAMED_MENU_ICON, value: 'general/add' }
