/**
 * What closing a card or a tab asks and offers (卡片实现规格 8.1, 8.2): the shell's question when a tab has not finished
 * something, the card fading out, and the bar that undoes a card close. The stage runs the flow; this is what it is
 * given to run it with.
 * @module
 */
import type { ConfirmAnchor, ConfirmService, ToastService } from '@openatelier/shell/client/contract'
import type { CardId, ComponentId } from '../types.ts'

/** A card fades out and shrinks a little this long before it closes (8.1 第 4 条). */
export const CARD_CLOSE_MS = 140
/** How long the bar after a card close offers to undo it (8.1 第 5 条). */
export const CLOSE_UNDO_MS = 6000

/** The words of the question and the bar, in the window's language. */
export interface CardClosingCopy {
  /** 「关掉『卡名』这张卡？」 */
  readonly cardQuestion: (name: string) => string
  /** 「关掉页签『名字』？」 */
  readonly tabQuestion: (name: string) => string
  /** 「下面这些会一起关掉：」 */
  readonly goingWith: () => string
  /** 「没保存」 */
  readonly unsaved: () => string
  /** 「进程在跑」 */
  readonly running: () => string
  /** 「关掉」 */
  readonly close: () => string
  /** 「关掉其他页签？」 */
  readonly otherTabsQuestion: () => string
  /** 「关掉其他」 */
  readonly closeOthers: () => string
  /** 「已关闭『卡名』」 */
  readonly closed: (name: string) => string
  /** The undo button's tip: 「6 秒内有效；之后用 ⇧⌘T 重开」, with the live keys. */
  readonly undoTip: () => string
}

/** Where a close was asked from: a card, or one of its tabs. */
export interface CloseOrigin {
  readonly cardId: CardId
  readonly tabId?: ComponentId
}

/** The stage's hold on the shell and the screen while it closes a card or a tab. */
export interface CardClosingServices {
  readonly confirm: ConfirmService
  readonly toasts: ToastService
  readonly copy: CardClosingCopy
  /**
   * The close button a question grows from (8.1 第 3 条, 第 18 节): the card's, or the tab's ×.
   * @returns its screen rectangle; undefined while it is not drawn.
   */
  readonly closeAnchorOf: (origin: CloseOrigin) => ConfirmAnchor | undefined
  /** `prefers-reduced-motion: reduce`: the card goes at once instead of fading out. */
  readonly isMotionReduced: () => boolean
}
