import type { SettingsCardWidth } from '@openatelier/sdk';

// 设置里一排卡怎么摆（需求 0048）：间距跟画布上的卡一样，每档宽度是固定的像素，窗口变宽变窄都不变

/** 卡和卡、卡和边上的间距。 */
const SETTINGS_GAP = 12;
/** 左边第一张卡（搜索和页签）的宽。 */
export const NAV_WIDTH = 212;
/** 各档宽度是多少像素。 */
export const CARD_WIDTH_PX: Readonly<Record<SettingsCardWidth, number>> = {
  list: 196,
  detail: 380,
  preview: 400,
  form: 520,
  wide: 780,
};

/** 搜索时右边只有结果那一张。 */
export const RESULTS_WIDTHS: readonly SettingsCardWidth[] = ['form'];

// 第一张卡一直钉在左边，别的卡能露出来的地方从它右边开始
const CARDS_LEFT = SETTINGS_GAP + NAV_WIDTH + SETTINGS_GAP;

/** 一列在整排里的位置（像素）。 */
export interface ColumnBox {
  readonly left: number;
  readonly width: number;
}

/** 各列在整排里的位置，和整排一共多宽（含最右边的间距）。 */
export function layoutColumns(widths: readonly SettingsCardWidth[]): {
  readonly boxes: readonly ColumnBox[];
  readonly contentWidth: number;
} {
  const boxes: ColumnBox[] = [];
  let left = CARDS_LEFT;
  for (const width of widths) {
    boxes.push({ left, width: CARD_WIDTH_PX[width] });
    left += CARD_WIDTH_PX[width] + SETTINGS_GAP;
  }
  return { boxes, contentWidth: left };
}

/**
 * 要把这一列整个露出来该滚到哪；已经整个露着时是 `null`。右边留出间距；比能露的地方还宽时对齐左边，
 * 从头看起。
 */
export function scrollLeftToShow(
  box: ColumnBox,
  view: { readonly scrollLeft: number; readonly width: number },
): number | null {
  const alignedLeft = box.left - CARDS_LEFT;
  const alignedRight = box.left + box.width + SETTINGS_GAP - view.width;
  if (view.scrollLeft > alignedLeft) {
    return alignedLeft;
  }
  return view.scrollLeft < alignedRight ? Math.min(alignedLeft, alignedRight) : null;
}
