/**
 * What a conversation tells the user through the notices (E6, S11 2.1): it replied, it waits for approval, it has a
 * question, it stopped on an error. Read from DSH's Session status table, the same one the chat tabs' chips read; a
 * notice's buttons answer the very request the card shows, so answering in a card or in the notice is one answer.
 * @module
 */
import type { PendingApproval } from '@deepseek-ai/dsh-client-ui-approval/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { PendingQuestion } from '@deepseek-ai/dsh-client-ui-user-questions/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import {
  QUESTION_CHOICES_MAX, type NoticeAbout, type NoticeAction, type NoticeActionEvent, type NoticeChannel, type NoticeKind,
} from '@openatelier/notices/client/contract'

/** The plugin the conversation's notices are recorded from. */
export const CHAT_NOTICE_PLUGIN = '@openatelier/component-chat'

const OPTION_ACTION_PREFIX = 'option/'
const ALLOW_ONCE_ACTION = 'allow-once'
const REJECT_ACTION = 'reject'

/** The words the notices say, in the window's language. */
export interface ChatNoticeCopy {
  readonly replied: string
  readonly approval: string
  readonly question: string
  readonly error: string
  /** 「去批准」「去回答」: the one button of the line an approval or a question rolls out (S11 2.8). */
  readonly goApprove: string
  readonly goAnswer: string
  readonly allowOnce: string
  readonly reject: string
  readonly allowedOnce: string
  readonly rejected: string
  readonly answered: string
  /** What the settings call each kind. */
  readonly listed: Readonly<Record<'approval' | 'question' | 'error' | 'replied' | 'repliedDetail', string>>
}

/** What the notices read of the conversations. */
export interface ChatNoticeSources {
  readonly table: HostObservable<SessionStatusSnapshot>
  /** @returns the conversation's name as its list shows it. */
  readonly titleOf: (sessionId: SessionId) => string
  /** @returns when the conversation last changed, so a reply posted again after a restart is the same notice. */
  readonly updatedAtOf: (sessionId: SessionId) => number | undefined
  /** @returns what an approval asks about, in the window's language. */
  readonly approvalSummary: (pending: PendingApproval) => string
  readonly copy: () => ChatNoticeCopy
}

type Pending = NonNullable<SessionStatus['pendingInteraction']>

/**
 * @param copy - the words.
 * @returns the kinds the conversation posts, with the colors S11 2.7 gives them.
 */
function chatKinds(copy: () => ChatNoticeCopy): readonly NoticeKind[] {
  return [
    {
      kind: 'chat.replied', level: 'info', icon: 'github/comment', tone: 'primary', defaultEvent: () => copy().replied,
      listed: () => ({ name: copy().listed.replied, description: copy().listed.repliedDetail }),
    },
    {
      kind: 'chat.approval', level: 'action', icon: 'status/warning', tone: 'attention',
      defaultEvent: () => copy().approval, goLabel: () => copy().goApprove, listed: () => ({ name: copy().listed.approval }),
    },
    {
      kind: 'chat.question', level: 'action', icon: 'status/warning', tone: 'attention',
      defaultEvent: () => copy().question, goLabel: () => copy().goAnswer, listed: () => ({ name: copy().listed.question }),
    },
    // Stopped on an error, the line's button says the notices' own 「去看看」.
    {
      kind: 'chat.error', level: 'action', icon: 'status/error', tone: 'danger',
      defaultEvent: () => copy().error, listed: () => ({ name: copy().listed.error }),
    },
  ]
}

/**
 * @param pending - a question.
 * @returns its choices as buttons, when it is one question picked from at most {@link QUESTION_CHOICES_MAX} options;
 * none otherwise (it is answered in the card, 「去回答 ›」).
 */
function choiceActions(pending: PendingQuestion): readonly NoticeAction[] {
  const [only, ...others] = pending.questions
  const options = only?.options ?? []
  const isOnePick = only !== undefined && others.length === 0 && only.multiSelect !== true
  const isFewChoices = options.length > 0 && options.length <= QUESTION_CHOICES_MAX
  if (!isOnePick || !isFewChoices) return []
  return options.map((option, index) => ({ id: `${OPTION_ACTION_PREFIX}${String(index)}`, label: option.label }))
}

/** The conversation's notices, kept in step with the Session status table. */
export class ChatNotices {
  private previous: SessionStatusSnapshot = new Map()
  /** The requests a notice stands for, by notice id. */
  private readonly asked = new Map<string, Pending>()
  /** The error notice standing for each Session's failure now, to resolve once it is over. */
  private readonly errors = new Map<SessionId, string>()

  /**
   * @param channel - the conversation's channel to the notices.
   * @param sources - the table and what names a conversation.
   */
  constructor(private readonly channel: NoticeChannel, private readonly sources: ChatNoticeSources) {}

  /** @returns stop posting, and take the kinds and the button handler away. */
  follow(): () => void {
    const releaseKinds = chatKinds(this.sources.copy).map(kind => this.channel.registerKind(kind))
    const releaseActions = this.channel.onAction((event) => { this.press(event) })
    const releaseTable = this.sources.table.subscribe(() => { this.update() })
    this.update()
    return () => {
      releaseTable()
      releaseActions()
      for (const release of releaseKinds) release()
    }
  }

  private update(): void {
    const table = this.sources.table.getSnapshot()
    for (const [sessionId, status] of table) this.follows(sessionId, status, this.previous.get(sessionId))
    for (const [sessionId, before] of this.previous) {
      if (!table.has(sessionId)) this.follows(sessionId, undefined, before)
    }
    this.previous = table
  }

  /** Post, resolve or leave a conversation's notices as its status moved from `before` to `now`. */
  private follows(sessionId: SessionId, now: SessionStatus | undefined, before: SessionStatus | undefined): void {
    const about = { sessionId: toOaSessionId(sessionId) }
    const title = this.sources.titleOf(sessionId)
    const isNewReply = now?.completionUnread === true && before?.completionUnread !== true && !now.completionFailed
    if (isNewReply) {
      const updatedAt = this.sources.updatedAtOf(sessionId) ?? Date.now()
      this.channel.post({ id: `replied/${sessionId}/${String(updatedAt)}`, kind: 'chat.replied', title, about })
    }
    if (now?.completionFailed === true && before?.completionFailed !== true) {
      // Each failure is a notice of its own, as each reply is: the same id again would be taken for the one already
      // resolved and dropped (审查 4.1); after a restart the same failure keeps its id and is not new.
      const failedAt = this.sources.updatedAtOf(sessionId) ?? Date.now()
      const errorId = `error/${sessionId}/${String(failedAt)}`
      this.errors.set(sessionId, errorId)
      this.channel.post({ id: errorId, kind: 'chat.error', title, about })
    }
    const errorId = this.errors.get(sessionId)
    if (now?.completionFailed !== true && errorId !== undefined) {
      this.errors.delete(sessionId)
      this.channel.resolve(errorId)
    }
    const pending = now?.pendingInteraction
    const pendingBefore = before?.pendingInteraction
    if (pending?.key === pendingBefore?.key) return
    // Answered in a card, or gone with its turn: the notice is dealt with all the same (S11 2.4 第 2 条).
    if (pendingBefore !== undefined) this.settle(this.askId(pendingBefore))
    if (pending !== undefined) this.ask(pending, title, about)
  }

  private askId(pending: Pending): string {
    return `ask/${pending.key}`
  }

  private ask(pending: Pending, title: string, about: NoticeAbout): void {
    const id = this.askId(pending)
    this.asked.set(id, pending)
    const copy = this.sources.copy()
    if (pending.kind === 'approval') {
      // What the card alone shows, such as the command or the lines written, has to be seen before it is allowed.
      const isShownWhole = Object.keys(pending.presentation).length === 0
      const actions = isShownWhole ? [{ id: ALLOW_ONCE_ACTION, label: copy.allowOnce }, { id: REJECT_ACTION, label: copy.reject }] : []
      const summary = this.sources.approvalSummary(pending)
      this.channel.post({ id, kind: 'chat.approval', title, summary, about, ask: 'approval', actions })
      return
    }
    const [first] = pending.questions
    const actions = choiceActions(pending)
    this.channel.post({
      id, kind: 'chat.question', title, about, ask: 'question', actions,
      ...first === undefined ? {} : { summary: first.question },
    })
  }

  private settle(id: string, outcome?: string): void {
    if (!this.asked.delete(id)) return
    this.channel.resolve(id, outcome)
  }

  private press(event: NoticeActionEvent): void {
    const pending = this.asked.get(event.id)
    if (pending === undefined) return
    const copy = this.sources.copy()
    const answering = this.answer(pending, event.actionId, copy)
    if (answering === undefined) return
    answering.promise.then(() => { this.settle(event.id, answering.outcome) }).catch((error: unknown) => {
      // The request stays open in its card, so the user can still answer it there.
      console.error('component-chat: answering from a notice failed', error)
    })
  }

  private answer(pending: Pending, actionId: string, copy: ChatNoticeCopy): { promise: Promise<void>; outcome: string } | undefined {
    if (pending.kind === 'approval') {
      if (actionId === ALLOW_ONCE_ACTION) return { promise: pending.answer('allowed-once'), outcome: copy.allowedOnce }
      if (actionId === REJECT_ACTION) return { promise: pending.answer('rejected'), outcome: copy.rejected }
      return undefined
    }
    const [only] = pending.questions
    const option = only?.options?.[Number(actionId.slice(OPTION_ACTION_PREFIX.length))]
    if (only === undefined || option === undefined || !actionId.startsWith(OPTION_ACTION_PREFIX)) return undefined
    return { promise: pending.answer({ answers: [{ id: only.id, selected: [option.label] }] }), outcome: copy.answered }
  }
}
