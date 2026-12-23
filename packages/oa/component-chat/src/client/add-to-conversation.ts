/**
 * 「添加到对话…」 (S9 七, L4): a file goes into the conversation the user picks, not into the one it was right-clicked in.
 * The choices are the conversations open on the canvas shown: the one that took a file this way last (「上次用的」, in
 * this window, not stored), the one the focused card shows (「正在看」; a maximized card is the focused one), then the
 * rest from the card drawn on top down; each conversation once. The file goes into the picked conversation's draft,
 * unsent, and the canvas brings its tab to the user with the keyboard in its input; 「新开一个对话」 opens a new card
 * beside the focused one first.
 * @module
 */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { Context } from '@deepseek-ai/cordis'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { isOutOfReach, type CanvasExcerptMenuTarget, type CanvasId, type ComponentId } from '@openatelier/canvas/client/contract'
import { toDshSessionId } from '@openatelier/chat-content-embedded/session-ids'
import type { ChatContentProvider } from './service.ts'
import { OA_CHAT_NOT_FOUND, OA_CHAT_UNSUPPORTED_ATTACH } from './error-codes.ts'
import type { CanvasSessions, ConversationTab } from './sessions.ts'
import { claimantOf } from './starting.tsx'

/** A conversation a file can go into, as the chooser lists it. */
export interface ConversationChoice {
  readonly componentId: ComponentId
  readonly title: string
  /** It took a file through 「添加到对话…」 last, on this canvas, in this window. */
  readonly isLastUsed: boolean
  /** The focused card shows it. */
  readonly isViewing: boolean
  /** Its draft takes a file now (not while it is sending). */
  readonly canTake: boolean
  /** Its host is out of the window's reach (过目单 141): it is listed, greyed, and takes nothing. */
  readonly isOutOfReach: boolean
}

/** What a conversation's row says besides its title. */
export interface ChoiceWords {
  /** The title of the choices, above the first: which file goes where. */
  readonly heading: string
  readonly lastUsed: string
  readonly viewing: string
  /** Why a conversation cannot take the file now. */
  readonly cannotTake: string
  /** 「不在线」: why a conversation whose host is out of reach is greyed. */
  readonly offline: string
}

/** How a conversation's row reads in the chooser (S9 七): its tag, or why it is greyed. */
export interface ChoiceLook {
  readonly headingBefore?: { readonly label: string }
  readonly note?: string
  readonly noteStyle?: 'tag'
  readonly disabled?: true
  readonly disabledReason?: string
}

/**
 * How a conversation's row reads: the first one carries the heading; 「上次用的」 or else 「正在看」 as a tag; one whose
 * host is out of reach is greyed with 「不在线」, and one that cannot take the file otherwise is greyed with why.
 * @param choice - the conversation.
 * @param isFirst - it is the first row.
 * @param words - the words.
 * @returns the row's look.
 */
export function choiceLook(choice: ConversationChoice, isFirst: boolean, words: ChoiceWords): ChoiceLook {
  let note: string | undefined
  if (choice.isLastUsed) note = words.lastUsed
  else if (choice.isViewing) note = words.viewing
  let disabledReason: string | undefined
  if (choice.isOutOfReach) disabledReason = words.offline
  else if (!choice.canTake) disabledReason = words.cannotTake
  return {
    ...isFirst ? { headingBefore: { label: words.heading } } : {},
    ...note === undefined ? {} : { note, noteStyle: 'tag' },
    ...disabledReason === undefined ? {} : { disabled: true, disabledReason },
  }
}

/** Picks the conversation a file goes into, and puts it there. */
export class AddToConversation {
  private readonly lastUsed = new Map<CanvasId, ComponentId>()

  /**
   * @param ctx - the plugin's context: the canvas and the Sessions.
   * @param sessions - the conversation tabs and how a new one is made.
   * @param providers - the content providers, one of which shows each conversation.
   * @param untitled - what a conversation without a title is called.
   */
  constructor(
    private readonly ctx: Context,
    private readonly sessions: CanvasSessions,
    private readonly providers: HostObservable<readonly ChatContentProvider[]>,
    private readonly untitled: () => string,
  ) {}

  /**
   * The conversations open on the canvas shown, in the order the chooser lists them.
   * @param signal - aborted when the chooser goes away.
   * @param targetId - a drop names its own tab, even if the menu lists a sibling.
   * @returns the choices; empty when no conversation is open here.
   */
  async choices(signal: AbortSignal, targetId?: string): Promise<readonly ConversationChoice[]> {
    const canvasId = this.ctx.canvas.currentCanvas.getSnapshot()
    const cards = this.ctx.canvas.cards.getSnapshot().filter(card => card.canvasId === canvasId && card.status === 'open')
    const zOf = new Map(cards.map(card => [card.id, card.z]))
    const focused = this.ctx.canvas.focused.getSnapshot()?.componentId
    const lastUsed = this.lastUsed.get(canvasId)
    const viewing = this.sessions.conversationTabs().find(tab => tab.componentId === focused)?.target.session
    const rank = (tab: ConversationTab): number => {
      if (tab.componentId === lastUsed) return 0
      if (tab.target.session === viewing) return 1
      return 2
    }
    const ordered = this.sessions.conversationTabs()
      .filter(tab => tab.isOpen && zOf.has(tab.cardId) && (targetId === undefined || tab.componentId === targetId))
      .sort((left, right) => rank(left) - rank(right) || (zOf.get(right.cardId) ?? 0) - (zOf.get(left.cardId) ?? 0))
    const shown = new Set<string>()
    const once = ordered.filter((tab) => {
      const isFirst = !shown.has(tab.target.session)
      shown.add(tab.target.session)
      return isFirst
    })
    return Promise.all(once.map(async (tab) => {
      const provider = await claimantOf(this.providers.getSnapshot(), tab.target, tab.hostId, signal)
      return {
        componentId: tab.componentId,
        title: this.ctx.canvas.titleOf(tab.componentId)?.getSnapshot() ?? this.untitled(),
        isLastUsed: tab.componentId === lastUsed,
        isViewing: tab.target.session === viewing,
        canTake: provider?.canAttach?.(tab.target, tab.hostId) ?? false,
        isOutOfReach: isOutOfReach(this.ctx.canvas.tabStatusOf(tab.componentId).getSnapshot()),
      }
    }))
  }

  /**
   * Put references into a conversation's draft and bring its tab to the user with the keyboard in its input.
   * @param componentId - the conversation's tab.
   * @param references - what goes in.
   */
  add(componentId: ComponentId, references: readonly ReferenceInsert[]): Promise<void> {
    return this.put(componentId, (provider, { target, hostId }) => provider?.attach?.(target, hostId, references) === true)
  }

  /**
   * Put part of a file into a conversation's draft and bring its tab to the user with the keyboard in its input.
   * @param componentId - the conversation's tab.
   * @param excerpt - the selected lines and where they are from.
   */
  quote(componentId: ComponentId, excerpt: CanvasExcerptMenuTarget): Promise<void> {
    return this.put(componentId, (provider, { target, hostId }) => provider?.quote?.(target, hostId, excerpt) === true)
  }

  private async put(
    componentId: ComponentId, take: (provider: ChatContentProvider | undefined, tab: ConversationTab) => boolean,
  ): Promise<void> {
    const tab = this.sessions.conversationTabs().find(candidate => candidate.componentId === componentId)
    if (tab === undefined) throw new HarnessError('The conversation is gone', OA_CHAT_NOT_FOUND)
    const provider = await claimantOf(this.providers.getSnapshot(), tab.target, tab.hostId, AbortSignal.timeout(CLAIM_WAIT_MS))
    if (!take(provider, tab)) throw new HarnessError('The conversation would not take the file', OA_CHAT_UNSUPPORTED_ATTACH)
    this.lastUsed.set(this.ctx.canvas.currentCanvas.getSnapshot(), componentId)
    await this.ctx.canvas.reveal(componentId, { userInitiated: true, focus: true })
  }

  /**
   * Let files from the system go into a conversation as if dropped on it (a drop on the empty canvas, S9 L6).
   * @param componentId - the conversation's tab.
   * @param files - the files.
   */
  async addFiles(componentId: ComponentId, files: readonly File[]): Promise<void> {
    if (!await this.ctx.canvas.dropFiles(componentId, files)) {
      throw new HarnessError('The conversation would not take the files', OA_CHAT_UNSUPPORTED_ATTACH)
    }
    this.lastUsed.set(this.ctx.canvas.currentCanvas.getSnapshot(), componentId)
  }

  /**
   * Open a new conversation beside the focused card, in the workspace of a conversation the user was in, and hand it
   * what goes in once its Session exists.
   * @param near - that conversation's Session; the focused one's when not given, the default workspace without either.
   * @param put - puts what goes in into the new conversation's tab.
   */
  async inNew(near: SessionId | undefined, put: (componentId: ComponentId) => Promise<void>): Promise<void> {
    const focused = this.ctx.canvas.focused.getSnapshot()?.componentId
    const focusedTab = this.sessions.conversationTabs().find(tab => tab.componentId === focused)
    const focusedSession = focusedTab === undefined ? undefined : toDshSessionId(focusedTab.target.session)
    const session = await this.sessions.createBlank(near ?? focusedSession)
    if (session === undefined) return
    const tab = this.sessions.conversationTabs().find(candidate => toDshSessionId(candidate.target.session) === session)
    if (tab === undefined) throw new HarnessError('The new conversation is gone', OA_CHAT_NOT_FOUND)
    await put(tab.componentId)
  }
}

/** How long a provider may take to say it shows a conversation before the file is refused. */
const CLAIM_WAIT_MS = 5000
