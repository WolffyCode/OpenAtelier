import type { CardState } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';

// 视口两边各多算几列：卡片快滚进来时视图已经挂好，不会一露头才开始画
const OFFSCREEN_MARGIN_COLS = 4;

/** 普通卡里露在视口（含两边余量）里的那些；固定的、悬浮的和放大的卡由运行时自己算。 */
export function visibleScrollCardIds(
  cards: readonly CardState[],
  view: { readonly firstCol: number; readonly colCount: number },
): CardId[] {
  const from = view.firstCol - OFFSCREEN_MARGIN_COLS;
  const to = view.firstCol + view.colCount + OFFSCREEN_MARGIN_COLS;
  return cards.flatMap((card) => {
    const isInView =
      card.status === 'normal' && card.rect.col < to && card.rect.col + card.rect.w > from;
    return isInView ? [card.id] : [];
  });
}
