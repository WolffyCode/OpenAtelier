/**
 * Contract of the chat component (browser side): types and constants. The chat registers its own scenes and target types.
 * @module @openatelier/component-chat/client/contract
 */
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { z } from 'zod'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { CanvasComponentInfo } from '@openatelier/canvas/client/contract'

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
  web: 'openatelier.chat/web',
  subagent: 'openatelier.chat/subagent',
} as const

/** Persisted state of the `openatelier.chat` kind. */
export interface ChatState { readonly target: ConversationTarget }

declare module '@openatelier/canvas/client/contract' {
  interface CanvasSceneMap {
    [CHAT_SCENES.conversation]: { readonly target: ConversationTarget }
    [CHAT_SCENES.code]: AddressTarget
    [CHAT_SCENES.document]: AddressTarget
    [CHAT_SCENES.image]: AddressTarget
    [CHAT_SCENES.web]: AddressTarget
    [CHAT_SCENES.subagent]: AddressTarget
  }
  interface CanvasComponentStateMap {
    'openatelier.chat': ChatState
  }
}

/** The conversation target of one kind. */
export type ConversationTargetOf<T extends ConversationTargetKind> = Extract<ConversationTarget, { readonly type: T }>

/** Registration of one conversation target kind: its schema and identity rule. */
export interface ConversationTargetDefinition<T extends ConversationTargetKind = ConversationTargetKind> {
  readonly type: T
  readonly schema: z.ZodType<ConversationTargetOf<T>>
  readonly identity: (target: ConversationTargetOf<T>) => string
  /** The plugin name a tab shows ("needs plugin X") while nobody registers this kind. */
  readonly pluginLabel: () => string
}

/** A content provider. A body mounts only after every provider answered and exactly one answered `mine`. */
export interface ChatContentProvider {
  /** Also the key in the keyed slot `oa.chat.content`. */
  readonly id: string
  resolve(target: ConversationTarget, host: HostId | undefined, signal: AbortSignal): Promise<'mine' | 'not-mine'>
  /**
   * The same answer without waiting, for a provider that knows it at once (the local Sessions: local host, Session
   * target). When every provider answers here, a body mounts in the same render as its tab, with no 「正在加载」 between
   * (K12: the input of a Session just made is there for the keys typed while it was made).
   */
  claimNow?(target: ConversationTarget, host: HostId | undefined): 'mine' | 'not-mine'
  /**
   * Take the text the user typed into a chat card while its conversation was still being made, as its whole draft
   * (K12: ⇧⌘N shows an input at once): empty when nothing was typed, so a reused blank conversation brings none of the
   * text or attachments it held. Called once the conversation exists, then again with each change until the card's
   * own body shows; without it that text is dropped.
   */
  adoptDraft?(target: ConversationTarget, host: HostId | undefined, text: string): void
  /**
   * Whether the conversation's draft takes references now (「添加到对话…」, S9 七): not while it is sending, nor before
   * its conversation exists. Without it, the conversation is not offered.
   */
  canAttach?(target: ConversationTarget, host: HostId | undefined): boolean
  /**
   * Put references into the conversation's draft, unsent, after what is there (「添加到对话…」).
   * @returns whether the draft took them.
   */
  attach?(target: ConversationTarget, host: HostId | undefined, references: readonly ReferenceInsert[]): boolean
}

/** `ctx.chatComponent`. */
export interface ChatComponentService {
  registerTargetType<T extends ConversationTargetKind>(definition: ConversationTargetDefinition<T>): () => void
  registerContentProvider(provider: ChatContentProvider): () => void
  /** Sessions held by chat components on the canvas, closed cards included. */
  readonly sessionsOnCanvas: HostObservable<ReadonlySet<OaSessionId>>
}

/** What an `oa.chat.content` body receives. */
export interface ChatContentInfo {
  readonly target: ConversationTarget
  readonly host: HostId | undefined
  readonly component: CanvasComponentInfo<ChatKind>['component']
  readonly focus: Pick<CanvasComponentInfo<ChatKind>['actions'], 'claimFocus' | 'focusTaken'>
  /** The body switched Sessions (a Workspace picked on the first screen): the component updates its state. */
  replaceTarget(next: ConversationTarget): void
}
/** The `useChatContentInfo` hook a content body receives. */
export type UseChatContentInfo = () => ChatContentInfo

/** Service name of {@link ChatComponentService}. */
export const CHAT_COMPONENT_SERVICE = 'chatComponent'
/** Keyed slot of conversation content bodies; keys are provider ids. */
export const CHAT_CONTENT_SLOT = 'oa.chat.content'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** The chat component service, provided by `@openatelier/component-chat`. */
    chatComponent: ChatComponentService
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /**
     * The conversation content of one content provider. Register under the provider's `id`; the component receives
     * `useChatContentInfo` for the target that provider claimed. Without a registration the tab shows no content.
     */
    'oa.chat.content': {
      kind: 'keyed'
      scope: 'root'
      hookContext: HostObservable<ChatContentInfo>
      inject: { hooks: { chatContentInfo: SlotHookFactory<'oa.chat.content', UseChatContentInfo> } }
    }
  }
}
