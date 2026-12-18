/**
 * What the stage holds of the shell and the screen: the question before a close, the bar at the bottom centre, where a
 * close button is drawn, whether motion is reduced, and the words of closing (卡片实现规格 8.1, 8.2), of taking
 * stacks apart (S10 三) and of refusing dragged-in files (过目单 141).
 * @module
 */
import type { ConfirmAnchor, ConfirmService, ToastService } from '@openatelier/shell/client/contract'
import type { CardClosingCopy, CloseOrigin } from './card-closing.ts'
import type { CardStackingCopy } from './card-stacking.ts'

/** The stage's hold on the shell and the screen. */
export interface StageShellServices {
  readonly confirm: ConfirmService
  readonly toasts: ToastService
  /**
   * The close button a question grows from (8.1 第 3 条, 第 18 节): the card's, or the tab's ×.
   * @returns its screen rectangle; undefined while it is not drawn.
   */
  readonly closeAnchorOf: (origin: CloseOrigin) => ConfirmAnchor | undefined
  /** `prefers-reduced-motion: reduce`: a closed card goes at once, a card taken off a stack jumps to its spot. */
  readonly isMotionReduced: () => boolean
  readonly closingCopy: CardClosingCopy
  readonly stackingCopy: CardStackingCopy
  /** 「后台不在线，连上以后再加」: files let go on a card whose tab's host is out of reach. */
  readonly outOfReachDrop: () => string
  /** What the zoom chip is drawn as on its bar now, from the shell (`ctx.barButtons.anchorOf`); undefined off the bars. */
  readonly zoomChip: () => HTMLElement | undefined
}
