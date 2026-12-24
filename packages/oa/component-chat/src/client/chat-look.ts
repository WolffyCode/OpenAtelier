/**
 * How conversations look in the shared menus (「添加到对话…」, S9 七): a conversation in the kind's own glyph and colour, as its
 * tabs show it, drawn by the canvas's kind renderer, and the plus of a new one by the brand's icon table.
 * @module
 */
import { KIND_MENU_ICON } from '@openatelier/canvas/client/contract'
import { NAMED_MENU_ICON } from '@openatelier/ui-brand/client/icons'
import { CHAT_KIND } from '../contract.ts'

/** The plugin's package name, under which it gives its icon. */
export const CHAT_PLUGIN = '@openatelier/component-chat'

/** The plugins whose cards show what a conversation opens; those links look like them. */
export const CONTENT_PLUGINS = {
  folder: '@openatelier/component-files',
  terminal: '@openatelier/component-terminal',
  web: '@openatelier/component-browser',
} as const

/** Menu icon of a conversation. */
export const CONVERSATION_MENU_ICON = { key: KIND_MENU_ICON, value: CHAT_KIND }
/** Menu icon of 「新开一个对话」. */
export const NEW_CONVERSATION_MENU_ICON = { key: NAMED_MENU_ICON, value: 'general/add' }
