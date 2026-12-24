/**
 * Browser contract of the notices (S11 二): the one way a plugin, a card or the host itself tells the user something,
 * and what the notice center, the line that rolls out of the bell and the dots at the canvas edges are drawn from.
 * Whoever has something to say posts a notice; only the host decides how it shows. Types and constants only.
 * @module @openatelier/notices/client/contract
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasMark, CanvasSummary } from '@openatelier/canvas/client/canvases-contract'
import type { ContentPlace } from '@openatelier/canvas/client/contract'
import type { CanvasId, CardId, ComponentId } from '@openatelier/canvas/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { IconName } from '@openatelier/ui-brand/client/icons'

/**
 * How much a notice asks of the user (S11 2.1): `action` needs the user (waiting for approval, a question, a run that
 * stopped on an error) and stays until its plugin resolves it; `info` tells the user something (replied, done) and
 * rolls back into the bell after 5 seconds; `quiet` is only recorded (the backend back, an update downloaded).
 */
export type NoticeLevel = 'action' | 'info' | 'quiet'

/**
 * The color of a kind's square in the notice center (S11 2.7), by name: the host picks the token, a plugin cannot set
 * a color (S11 2.3). `primary` replied, `attention` waiting for approval or a question, `secondary` a card opened,
 * `success` done, `danger` an error, `muted` the backend, `link` an update.
 */
export type NoticeTone = 'primary' | 'attention' | 'secondary' | 'success' | 'danger' | 'muted' | 'link'

/** A notice's kind as its plugin registers it; a notice never posts above its kind's level. */
export interface NoticeKind {
  /** Unique across plugins, such as `chat.replied`; the settings turn `info` kinds off, whose notices are then `quiet`. */
  readonly kind: string
  readonly level: NoticeLevel
  readonly icon: IconName
  readonly tone: NoticeTone
  /** The short phrase a notice of this kind says when it gives none, such as 「回了话」; localized. */
  readonly defaultEvent: () => string
  /**
   * The words of the one button on the line an `action` notice of this kind rolls out (S11 2.8), such as 「去批准」;
   * localized. Pressed, it goes where the notice points, as the line does. Without one the line says 「去看看」.
   */
  readonly goLabel?: () => string
  /** How the settings list the kind, localized; by its default phrase when not given. A `quiet` kind is not listed. */
  readonly listed?: () => { readonly name: string; readonly description?: string }
}

/** Where a notice goes when the user opens it: a Session's cards, a card or one of its tabs, or a settings page. */
export type NoticeTarget =
  | { readonly sessionId: string }
  | { readonly cardId: CardId; readonly tabId?: ComponentId }
  | { readonly settings: string }

/** One of a notice's buttons; the host draws it and calls its plugin back. */
export interface NoticeAction {
  /** Unique within the notice. */
  readonly id: string
  /** Localized. */
  readonly label: string
}

/** What a notice is about, besides the plugin and host the host fills in: a Session, or a card and a tab. */
export interface NoticeAbout {
  readonly sessionId?: string
  readonly canvasId?: CanvasId
  readonly cardId?: CardId
  readonly tabId?: ComponentId
}

/**
 * What a notice asks of the user, besides its buttons (S11 2.7): `approval` draws the first button filled and offers the
 * command to look at; `question` numbers its buttons, which the number keys press too, and offers to go and answer.
 */
export type NoticeAsk = 'approval' | 'question'

/** The command an approval is about, drawn in monospace under the notice when the user looks at it. */
export interface NoticeCommand {
  readonly text: string
  /** The folder it runs in, drawn before it. */
  readonly cwd?: string
}

/** A notice as its plugin posts it (S11 2.2). The host adds where it came from and when. */
export interface NoticePost {
  /** Unique within the plugin; posting again under the same id changes that notice. */
  readonly id: string
  /** A registered kind. */
  readonly kind: string
  /** The kind's level when not given; never above it. */
  readonly level?: NoticeLevel
  /** Usually the Session's or the card's name; the host cuts it at 24 characters. */
  readonly title: string
  /** The kind's default when not given. */
  readonly event?: string
  /** Plain text, at most two lines as the host draws it; never HTML. */
  readonly summary?: string
  readonly about?: NoticeAbout
  readonly target?: NoticeTarget
  /**
   * Drawn on the notice's row, the first the main one: at most {@link NOTICE_ACTIONS_MAX}; a question gives its choices,
   * at most {@link QUESTION_CHOICES_MAX}. The host drops the ones past that.
   */
  readonly actions?: readonly NoticeAction[]
  readonly ask?: NoticeAsk
  /** For an `approval`: what it would run. */
  readonly command?: NoticeCommand
  /** For an `approval`: a wider yes (「这个会话都允许」), drawn only while the user looks at the command. */
  readonly wider?: NoticeAction
  /** Notices under one key merge into one, showing the newest; the Session when there is one, else the card. */
  readonly groupKey?: string
}

/** What a plugin may change of a notice it posted. */
export type NoticePatch = Partial<Omit<NoticePost, 'id' | 'kind'>>

/** A press on one of a notice's buttons, handed back to the plugin that posted it. */
export interface NoticeActionEvent {
  /** The notice's id within the plugin. */
  readonly id: string
  readonly actionId: string
}

/**
 * One plugin's channel to the notices (S11 2.3): it posts, changes and withdraws its own notices, resolves its `action`
 * ones, registers its kinds and hears its buttons. It cannot draw on the canvas, move the camera or take the focus.
 */
export interface NoticeChannel {
  /**
   * @param kind - a kind of this plugin's notices.
   * @returns the disposer.
   */
  registerKind(kind: NoticeKind): () => void
  /** @param notice - a new notice, or a newer version of one under the same id. */
  post(notice: NoticePost): void
  /**
   * @param id - a notice this plugin posted.
   * @param patch - what changes.
   */
  update(id: string, patch: NoticePatch): void
  /** @param id - a notice this plugin posted; it goes, read or not. */
  withdraw(id: string): void
  /**
   * @param id - an `action` notice this plugin posted, now dealt with: the host takes it away.
   * @param outcome - what came of it, localized (「已允许一次」), shown on the notice for a moment.
   */
  resolve(id: string, outcome?: string): void
  /**
   * @param handler - called when the user presses one of this plugin's notices' buttons.
   * @returns the disposer.
   */
  onAction(handler: (event: NoticeActionEvent) => void): () => void
}

/** `ctx.notices`: what plugins post through. */
export interface NoticesService {
  /**
   * @param pluginId - the plugin posting, which the host records as the notices' source.
   * @param pluginName - the plugin's name in the settings, localized; its id when not given.
   * @returns the plugin's channel.
   */
  channel(pluginId: string, pluginName?: () => string): NoticeChannel
}

/** A notice's identity across plugins: its plugin's id and its own. */
export type NoticeKey = string & { readonly __noticeKey: true }

/** Where a notice came from, as the host recorded it. */
export interface NoticeSource extends NoticeAbout {
  readonly pluginId: string
  readonly hostId: HostId
}

/** A canvas as the notice center names it. */
export interface NoticeCanvas {
  readonly id: CanvasId
  readonly name: string
  readonly color: CanvasSummary['color']
}

/** An older notice merged under a newer one of its group (「还有 n 条」). */
export interface MergedNotice {
  readonly key: NoticeKey
  readonly event: string
  readonly summary?: string
  readonly time: number
  readonly isRead: boolean
}

/** A notice as the center, the rolling line and the dots draw it: what was posted, with what the host knows of it. */
export interface NoticeView {
  readonly key: NoticeKey
  readonly kind: string
  readonly level: NoticeLevel
  readonly icon: IconName
  /** Its kind's. */
  readonly tone: NoticeTone
  readonly title: string
  /** The posted phrase, or the kind's default. */
  readonly event: string
  /** Its kind's `goLabel`: the one button of the line it rolls out; undefined when the kind gives none. */
  readonly goLabel?: string
  readonly summary?: string
  /** When it was posted or last changed (`Date.now()` time). */
  readonly time: number
  readonly source: NoticeSource
  /** The name of the kind of the tab it comes from, localized (「对话」「浏览器页签」); undefined when not from a tab. */
  readonly sourceKindName?: string
  readonly target?: NoticeTarget
  readonly actions: readonly NoticeAction[]
  readonly ask?: NoticeAsk
  readonly command?: NoticeCommand
  readonly wider?: NoticeAction
  /** An `action` notice its plugin has resolved. */
  readonly isResolved: boolean
  /** Resolved less than 2 seconds ago: it still stands with the notices that need the user, showing its outcome. */
  readonly isSettling: boolean
  /** What came of a resolved notice, as its plugin said. */
  readonly outcome?: string
  readonly isRead: boolean
  /** Posted by the application itself (the backend, updates): the center groups it under 「软件和后台」. */
  readonly isFromApp: boolean
  /** The older notices of the same group merged into this one, newest first. */
  readonly merged: readonly MergedNotice[]
  /** How many cards show its Session, over every canvas; 0 when it has none or is not about a Session. */
  readonly cardCount: number
  /** The canvas of the card it comes from; for a Session open on several canvases, the one looked at last. */
  readonly canvas?: NoticeCanvas
}

/** The bell's count: unread notices but `quiet` ones, and whether one of them needs the user. */
export interface UnreadCount {
  readonly count: number
  readonly hasAction: boolean
}

/** The one line rolling out of the bell (S11 2.5): one notice, or several that came within 1.5 seconds. */
export interface NoticeRoll {
  readonly notices: readonly NoticeView[]
  /** `action` when any of them needs the user: amber, and it stays until opened. */
  readonly level: 'action' | 'info'
}

/** Notices cleared from the center, and taking that back. */
export interface ClearedNotices {
  readonly count: number
  undo(): void
}

/**
 * What opening a notice did (S11 2.10): went to its card (switching canvas first when needed) or opened a card on the
 * canvas shown when its Session has none, or asks which of several cards.
 */
export type NoticeOpening =
  | { readonly kind: 'went' }
  | { readonly kind: 'choose'; readonly places: readonly ContentPlace[]; readonly preferred?: ContentPlace }

/**
 * `ctx.noticeCenter`: the notices as the center, the rolling line and the canvas list draw them, and what the user does
 * with them. The rules (what is read, what rolls and when, what is kept) are here, not in the drawing.
 */
export interface NoticeCenterService {
  /** Every notice kept, newest first, merged by group. */
  readonly notices: HostObservable<readonly NoticeView[]>
  readonly unread: HostObservable<UnreadCount>
  /** The line rolling out of the bell now; undefined while none does. */
  readonly rolling: HostObservable<NoticeRoll | undefined>
  /** Do not disturb: only `action` notices roll out. Kept on this device. */
  readonly doNotDisturb: HostObservable<boolean>
  /**
   * Each canvas with unread notices but `quiet` ones (S13 十: the dot after a canvas's name): the highest level, worded
   * by the newest notice of that level. The canvas leaves out the one shown.
   */
  readonly unreadByCanvas: HostObservable<ReadonlyMap<CanvasId, CanvasMark>>
  /** @param isHeld - the pointer rests on the rolling line: its 5 seconds stand still. */
  holdRoll(isHeld: boolean): void
  /** Put the rolling line away. */
  dismissRoll(): void
  markRead(key: NoticeKey): void
  /** Every notice but the `action` ones. */
  markAllRead(): void
  /**
   * @param key - a notice; an `action` one that is not resolved cannot be cleared.
   * @returns what was cleared.
   */
  clear(key: NoticeKey): ClearedNotices
  /** @returns the read notices cleared, `action` ones not resolved staying. */
  clearRead(): ClearedNotices
  /**
   * @param key - a notice.
   * @param actionId - one of its buttons, handed to its plugin.
   */
  runAction(key: NoticeKey, actionId: string): void
  /**
   * Go where a notice points (S11 2.10); marks it read.
   * @param key - a notice.
   * @returns what it did, or the cards to choose from.
   */
  open(key: NoticeKey): Promise<NoticeOpening>
  /**
   * Go to the card picked for a notice, remembered as the one picked next time.
   * @param key - a notice.
   * @param place - one of the places `open` offered.
   */
  openPlace(key: NoticeKey, place: ContentPlace): Promise<void>
  setDoNotDisturb(isOn: boolean): void
}

/** A notice's row has at most this many buttons (S11 2.2). */
export const NOTICE_ACTIONS_MAX = 2
/**
 * A question picked from its choices (`ask: 'question'`, one question, one pick) has a numbered button per choice, up to
 * this many (S11 2.7); one with more, several picks or words to write is answered in its card (「去回答 ›」).
 */
export const QUESTION_CHOICES_MAX = 4

/** Service name of {@link NoticesService}. */
export const NOTICES_SERVICE = 'notices'
/** Service name of {@link NoticeCenterService}. */
export const NOTICE_CENTER_SERVICE = 'noticeCenter'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Posting notices, provided by `@openatelier/notices`. */
    notices: NoticesService
    /** The notices as they are drawn, provided by `@openatelier/notices`. */
    noticeCenter: NoticeCenterService
  }
}
