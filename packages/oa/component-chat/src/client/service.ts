/** Browser registrations, content slots and chat service. @module @openatelier/component-chat/client/service */
import type { ReferenceInsert, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable, SlotHookFactory } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { z } from 'zod'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { CanvasComponentInfo, CanvasExcerptMenuTarget, CardId, ComponentWriteResult } from '@openatelier/canvas/client/contract'
import type {
  AddressTarget, CHAT_SCENES, ChatKind, ChatState, ConversationTarget, ConversationTargetKind, ConversationTargetOf,
} from '../contract.ts'

declare module '@openatelier/canvas/client/contract' {
  interface CanvasSceneMap {
    [CHAT_SCENES.conversation]: { readonly target: ConversationTarget }
    [CHAT_SCENES.code]: AddressTarget
    [CHAT_SCENES.document]: AddressTarget
    [CHAT_SCENES.image]: AddressTarget
    [CHAT_SCENES.folder]: { readonly directory: string }
    [CHAT_SCENES.terminal]: { readonly terminalId: string; readonly place: SessionId }
    [CHAT_SCENES.web]: AddressTarget
    [CHAT_SCENES.subagent]: AddressTarget
  }
  interface CanvasComponentStateMap {
    'openatelier.chat': ChatState
  }
}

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
  /** Whether nothing is written or attached in the draft of a blank conversation; without it, none counts as such. */
  isUnwritten?(target: ConversationTarget, host: HostId | undefined): boolean
  /** Set a blank conversation no tab shows yet to everything another one is set to (see {@link WorkspaceSwitch.carrySettings}). */
  readonly carrySettings?: WorkspaceSwitch['carrySettings']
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
  /**
   * Put part of a file into the conversation's draft as a quote below its path and lines, unsent.
   * @returns whether the draft took it.
   */
  quote?(target: ConversationTarget, host: HostId | undefined, excerpt: CanvasExcerptMenuTarget): boolean
}

/** A blank tab switching workspaces, with the draft owned by its current Session. */
export interface WorkspaceSwitch {
  readonly info: Pick<ChatContentInfo, 'target' | 'replaceTarget'> & { readonly component: Pick<ChatContentInfo['component'], 'id'> }
  readonly signal: AbortSignal
  readonly workspace: Parameters<WorkspaceSelectedHandler>[0]
  /**
   * Set the new Session, which no tab shows yet, to everything the tab's Session is set to. While it cannot be, the tab
   * stays where it is: it rejects with the reason, in the user's words.
   */
  readonly carrySettings: (to: SessionId, from: SessionId) => Promise<void>
  /**
   * Wait until the draft can be moved, as while a word is being spelled with an input method: the tab keeps showing the
   * Session it is typed in. It ends at the latest when the signal aborts.
   */
  readonly readyToMove: () => Promise<void>
  readonly moveDraft: Parameters<WorkspaceSelectedHandler>[1]
}

/** A new conversation asked for in a card that may show one nothing is written in yet. */
export interface UnwrittenRequest {
  readonly cardId: CardId
  /** The project's workspace; undefined while there is none for conversations in no project. */
  readonly workspaceId: WorkspaceId | undefined
  /** Make a blank conversation there, for a card whose own is in another project. */
  readonly create: () => Promise<SessionId>
}

/** `ctx.chatComponent`. */
export interface ChatComponentService {
  /**
   * Register how a conversation target is validated and identified.
   * @param definition - target kind, state schema and identity rule.
   * @returns the disposer for this registration.
   */
  registerTargetType<T extends ConversationTargetKind>(definition: ConversationTargetDefinition<T>): () => void
  /**
   * Offer a body for conversations claimed by this provider.
   * @param provider - the provider keyed by its content slot id.
   * @returns the disposer for this registration.
   */
  registerContentProvider(provider: ChatContentProvider): () => void
  /**
   * Reserve a blank through the same queue as a new conversation.
   * @param request - the selection and the tab that made it.
   * @returns Resolves after handoff. A refusal leaves the draft in place, and so does an aborted signal at any time: a
   * write accepted after that is taken back.
   */
  switchWorkspace(request: WorkspaceSwitch): Promise<void>
  /**
   * Use the conversation nothing is written in yet that a card shows for a new one: in another project its tab goes on
   * with a blank conversation there, set as it was.
   * @param request - the card, the project and how to make a conversation in it.
   * @returns the conversation the tab shows now; undefined when the card has none, or the change did not land.
   * @throws when the new project does not have what the conversation was set to; the tab then stays as it was.
   */
  reuseUnwritten(request: UnwrittenRequest): Promise<OaSessionId | undefined>
  /** Sessions on the current canvas, closed cards included. */
  readonly sessionsOnCanvas: HostObservable<ReadonlySet<OaSessionId>>
}

/** What an `oa.chat.content` body receives. */
export interface ChatContentInfo {
  readonly target: ConversationTarget
  readonly host: HostId | undefined
  readonly component: CanvasComponentInfo<ChatKind>['component']
  readonly focus: Pick<CanvasComponentInfo<ChatKind>['actions'], 'claimFocus' | 'focusTaken'>
  /**
   * @param next - the conversation to show.
   * @returns Await `written` before moving a draft. On `rejected` the original target keeps it.
   */
  replaceTarget(next: ConversationTarget): Promise<ComponentWriteResult>
}
/** The `useChatContentInfo` hook a content body receives. */
export type UseChatContentInfo = () => ChatContentInfo

/** Service name of {@link ChatComponentService}. */
export const CHAT_COMPONENT_SERVICE = 'chatComponent'
/** Keyed slot of conversation content bodies; keys are provider ids. */
export const CHAT_CONTENT_SLOT = 'oa.chat.content'
/** List slot of the ways to begin from an empty conversation other than writing. */
export const CHAT_BEGINNING_SLOT = 'oa.chat.beginning'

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
    /**
     * One more button on the strip that names the project of an empty conversation, at its far end. The content body renders
     * the slot and gives a plain `button` with an icon and a `span` its look; without a registration the strip ends there.
     */
    'oa.chat.beginning': { kind: 'list'; scope: 'root' }
  }
}
