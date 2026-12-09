import { rectsOverlap, type CardState, type WorldRect } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';

// 只画眼前的卡（需求 0023 的二维版，需求 0186）：视口四周各外扩 1/4 屏，快平移进来的卡框和内容已经挂好，
// 不会一露头才开始画；外扩的数照 Cate（visibleNodes.ts:70）。停下再结算、每帧最多新挂一张、离开先藏后卸是 0193 的事
const MARGIN_RATIO = 0.25;
const BOTH_SIDES = 2;

function grown(viewport: WorldRect, ratio: number): WorldRect {
  const marginX = viewport.w * ratio;
  const marginY = viewport.h * ratio;
  return {
    x: viewport.x - marginX,
    y: viewport.y - marginY,
    w: viewport.w + marginX * BOTH_SIDES,
    h: viewport.h + marginY * BOTH_SIDES,
  };
}

/** 露在视口里的卡：页签的模型按它暂停、恢复。 */
export function cardIdsInView(cards: readonly CardState[], viewport: WorldRect): CardId[] {
  return cards.flatMap((card) => (rectsOverlap(card.rect, viewport) ? [card.id] : []));
}

/** 要画出来的卡：跟视口外扩 1/4 屏的那一块有交的，加上 `kept` 里一直画的（放大的、拖着的、选中的）。 */
export function cardIdsToDraw(
  cards: readonly CardState[],
  viewport: WorldRect,
  kept: ReadonlySet<CardId>,
): CardId[] {
  const reach = grown(viewport, MARGIN_RATIO);
  return cards.flatMap((card) =>
    kept.has(card.id) || rectsOverlap(card.rect, reach) ? [card.id] : [],
  );
}

/** 两组 id 是不是一模一样（顺序也一样）：一样就不用重画。 */
export function isSameIds(first: readonly CardId[], second: readonly CardId[]): boolean {
  return first.length === second.length && first.every((id, index) => second[index] === id);
}
