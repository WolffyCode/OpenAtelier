/** Chat scenes, targets and state shared with callers outside the browser. @module @openatelier/component-chat/contract */
import type { OaSessionId } from '@openatelier/agent-contracts/ids'

/** Registered by ui-workspace in its client shortcuts. */
export const NEW_SESSION_COMMAND = 'session.new'

/** The chat component kind. */
export const CHAT_KIND = 'openatelier.chat'
/** The literal type of {@link CHAT_KIND}. */
export type ChatKind = typeof CHAT_KIND

/**
 * Conversation target kinds; open to declaration merging. 1a has `session` only. Other kinds are merged in by the
 * package that provides them and registered through the chat component.
 */
export interface ConversationTargetMap {
  session: { readonly session: OaSessionId; readonly parent?: OaSessionId }
}
/** A merged conversation target kind. */
export type ConversationTargetKind = Extract<keyof ConversationTargetMap, string>
/** A conversation target: its `type` tag plus that kind's fields. */
export type ConversationTarget = {
  [T in ConversationTargetKind]: { readonly type: T } & ConversationTargetMap[T]
}[ConversationTargetKind]

/** What a tab names when it opens a file, a web page or a sub-agent: its path or address, as its links and tools say it. */
export interface AddressTarget {
  readonly address: string
}

/** Scenes opened by chat tabs and conversation lists. */
export const CHAT_SCENES = {
  conversation: 'openatelier.chat/conversation',
  code: 'openatelier.chat/code',
  document: 'openatelier.chat/document',
  image: 'openatelier.chat/image',
  folder: 'openatelier.chat/folder',
  terminal: 'openatelier.chat/terminal',
  web: 'openatelier.chat/web',
  subagent: 'openatelier.chat/subagent',
} as const

/** Persisted state of the `openatelier.chat` kind. */
export interface ChatState { readonly target: ConversationTarget }

/** The conversation target of one kind. */
export type ConversationTargetOf<T extends ConversationTargetKind> = Extract<ConversationTarget, { readonly type: T }>
