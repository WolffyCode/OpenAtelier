import { VISIBLE_COLS, type CardState } from '@openatelier/client-core';
import type { CanvasEnvironment } from '../canvas/canvas-environment.ts';

// 滚过去以后卡的旁边再留一列，不贴着视口的边
const MARGIN_COLS = 1;
const SMOOTH: ScrollBehavior = 'smooth';

/** 普通卡不在视口里就把画布滚过去，正好露出它；固定、悬浮的卡总在屏幕上。 */
export function scrollCardIntoView(environment: CanvasEnvironment, card: CardState): void {
  const viewport = environment.viewportRef.current;
  if (viewport === null || card.status !== 'normal') {
    return;
  }
  const viewCol = environment.currentViewCol();
  const { col, w } = card.rect;
  const isCutOnRight = col + w > viewCol + VISIBLE_COLS;
  if (col >= viewCol && !isCutOnRight) {
    return;
  }
  const firstCol = isCutOnRight ? col + w - VISIBLE_COLS + MARGIN_COLS : col - MARGIN_COLS;
  viewport.scrollTo({ left: Math.max(0, firstCol) * environment.metrics.colPx, behavior: SMOOTH });
}
