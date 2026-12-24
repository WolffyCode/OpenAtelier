/**
 * What closing a card or a tab asks and offers (卡片实现规格 8.1, 8.2): the shell's question when a tab has not finished
 * something, the card fading out, and the bar that undoes a card close. The stage runs the flow with its shell
 * services (stage-services.ts).
 * @module
 */
import type { CardId, ComponentId } from '../types.ts'
import type { ShownLinkItem } from './registry.ts'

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
  /** 「它连着 n 张卡，关掉以后这几条线断开，那几张卡留着：」 (S9 五) */
  readonly linkedBody: (count: number) => string
  /** A card this one's tabs open into: 「代码文件、文档 → 『卡名』」. */
  readonly linkOut: (items: readonly ShownLinkItem[], card: string) => string
  /** A card whose tabs open into this one: 「『卡名』 → 对话」. */
  readonly linkIn: (card: string, items: readonly ShownLinkItem[]) => string
}

/** Where a close was asked from: a card, or one of its tabs. */
export interface CloseOrigin {
  readonly cardId: CardId
  readonly tabId?: ComponentId
}
