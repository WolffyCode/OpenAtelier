import type { SettingsCardWidth } from '@openatelier/sdk';

// 设置里一排卡怎么摆（需求 0048）：间距跟画布上的卡一样，每档宽度是固定的像素。最右边那列撑到窗口右边，
// 一排放不下时照档位、整排横着滚（需求 0081）

/** 卡和卡、卡和边上的间距。 */
const SETTINGS_GAP = 12;
/** 左边第一张卡（搜索和页签）的宽。 */
export const NAV_WIDTH = 212;
/** 各档宽度是多少像素。 */
const CARD_WIDTH_PX: Readonly<Record<SettingsCardWidth, number>> = {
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

/** 各列在整排里的位置，和整排一共多宽（含最右边的间距）。`viewWidth` 是这一排露出来的宽度。 */
export function layoutColumns(
  widths: readonly SettingsCardWidth[],
  viewWidth: number,
): {
  readonly boxes: readonly ColumnBox[];
  readonly contentWidth: number;
} {
  const boxes: ColumnBox[] = [];
  let left = CARDS_LEFT;
  widths.forEach((width, index) => {
    const isLast = index === widths.length - 1;
    const room = viewWidth - left - SETTINGS_GAP;
    const boxWidth = isLast ? Math.max(CARD_WIDTH_PX[width], room) : CARD_WIDTH_PX[width];
    boxes.push({ left, width: boxWidth });
    left += boxWidth + SETTINGS_GAP;
  });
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
