import type { CardState, GridRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import type { GridCard } from './card-layers.ts';

// 视口两边各多算几列：卡片快滚进来时视图已经挂好，不会一露头才开始画
const OFFSCREEN_MARGIN_COLS = 4;
// 卡片框比页签内容便宜：左右各多半屏就先画好，滚得快时不会一露头才出来（需求 0023）
const FRAME_MARGIN_COLS = 16;

/** 滚动画布此刻看到的那几列。 */
interface ScrollView {
  readonly firstCol: number;
  readonly colCount: number;
}

function overlapsColumns(rect: GridRect, from: number, to: number): boolean {
  return rect.col < to && rect.col + rect.w > from;
}

/** 普通卡里露在视口（含两边余量）里的那些；固定的、悬浮的和放大的卡由运行时自己算。 */
export function visibleScrollCardIds(cards: readonly CardState[], view: ScrollView): CardId[] {
  const from = view.firstCol - OFFSCREEN_MARGIN_COLS;
  const to = view.firstCol + view.colCount + OFFSCREEN_MARGIN_COLS;
  return cards.flatMap((card) =>
    card.status === 'normal' && overlapsColumns(card.rect, from, to) ? [card.id] : [],
  );
}

/**
 * 普通卡里要画出来的那些（需求 0023）：跟视口左右各多 {@link FRAME_MARGIN_COLS} 列有重叠的，按模型里的位置
 * 或者拖动中让位后的位置（`pushedRects`）算；`kept` 里的一直画（正被拖着的、放大的）。滚出去的卡连框也不画，
 * 画布有多少屏，页面上都只有眼前这几屏的卡。
 */
export function scrollCardsToDraw(
  cards: readonly GridCard[],
  view: ScrollView,
  drag: {
    readonly pushedRects: ReadonlyMap<CardId, GridRect>;
    readonly kept: ReadonlySet<CardId>;
  },
): GridCard[] {
  const from = view.firstCol - FRAME_MARGIN_COLS;
  const to = view.firstCol + view.colCount + FRAME_MARGIN_COLS;
  return cards.filter((card) => {
    const pushed = drag.pushedRects.get(card.id);
    const isPushedIntoView = pushed !== undefined && overlapsColumns(pushed, from, to);
    return drag.kept.has(card.id) || overlapsColumns(card.rect, from, to) || isPushedIntoView;
  });
}
