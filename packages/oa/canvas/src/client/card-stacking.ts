/**
 * Taking stacked cards apart (S10 三): how long they slide and how long the bar offers to undo it, its words, and its
 * menu row, which the zoom menu and the empty canvas's menu both show. The stage runs it with its shell services
 * (stage-services.ts); where the cards go is layout/unstack.ts.
 * @module
 */
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { namedMenuIcon, type IconName } from '@openatelier/ui-brand/client/icons'

/** How long a card taken off a stack slides to its spot, and back on an undo (S10 UNSTACK.slideMs). */
export const UNSTACK_SLIDE_MS = 420
/** How long the bar after taking stacks apart offers to undo it (S10 UNSTACK.undoSeconds). */
export const UNSTACK_UNDO_MS = 6000
/** The stack's icon (S11 1.2): the zoom, the 「叠着 N」 badge and the row that takes the stacks apart show the same one. */
export const STACK_ICON: IconName = 'stack-cards'

/** The words of taking stacks apart: its menu row, its bar and why it is greyed, in the window's language. */
export interface CardStackingCopy {
  /** 「解开叠住的卡」 */
  readonly unstack: () => string
  /** 「已解开 N 张叠住的卡」 */
  readonly unstacked: (count: number) => string
  /** 「6 秒内有效」: the undo button's tip, the words the bar after closing a card uses too (G3, 卡片实现规格 8.1). */
  readonly undoTip: () => string
  /** 「先还原放大的卡」: why taking apart is greyed while a card is maximized. */
  readonly restoreFirst: () => string
  /** 「没有叠住的卡」 */
  readonly nothingStacked: () => string
}

/** What the row for taking stacks apart reads and runs: the stage. */
export interface Unstacking {
  unstack(): void
  unstackBlockedReason(): string | undefined
}

/**
 * The row 「解开叠住的卡」, greyed with its reason while a card is maximized or nothing is stacked.
 * @param stacking - the stage.
 * @param label - the row's words.
 * @returns the row.
 */
export function unstackItem(stacking: Unstacking, label: string): MenuAction {
  const reason = stacking.unstackBlockedReason()
  const greyed = reason === undefined ? {} : { disabled: true, disabledReason: reason }
  return { id: 'unstack', label, icon: namedMenuIcon(STACK_ICON), ...greyed, run: () => { stacking.unstack() } }
}
