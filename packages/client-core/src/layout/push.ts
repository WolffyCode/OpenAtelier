import type { CardId } from '@openatelier/sdk';
import { rectsOverlap, type GridRect } from './grid.ts';

/** 挤占时要摆的一张卡。 */
export interface PlacedCard {
  readonly id: CardId;
  readonly rect: GridRect;
}

/** {@link pushAside} 的结果：所有位置变了的卡，包含被拖的那张。 */
export type PushResult = readonly PlacedCard[];

// 按列从左到右处理：先被推的卡去推更右边的卡，不会来回推，也不会推两次
function byColumn(first: PlacedCard, second: PlacedCard): number {
  return first.rect.col - second.rect.col;
}

function shiftedRightOf(rect: GridRect, blocker: GridRect): GridRect {
  return { ...rect, col: blocker.col + blocker.w };
}

/**
 * 把一张卡摆到 `moving` 的位置，被它压住的卡一律向右让开，让到刚好不重叠为止；
 * 被让开的卡又压住了更右边的卡，就连锁让下去。画布向右无限延伸，所以总能放下。
 *
 * 只放同一层的卡：普通卡挤普通卡、固定卡挤固定卡，悬浮的卡不参与，调用方不要混进 `others`。
 * @returns 位置变了的卡（含被拖的那张）；`others` 都没被动到时只返回被拖的那张
 */
export function pushAside(moving: PlacedCard, others: readonly PlacedCard[]): PushResult {
  const settled: PlacedCard[] = [moving];
  const waiting = others.toSorted(byColumn);
  const moved: PlacedCard[] = [];
  for (const card of waiting) {
    let rect = card.rect;
    // 已经摆好的卡里，凡是压住它的，就把它推到那张卡右边；推完可能又压住下一张，所以要再扫一遍
    let isSettled = false;
    while (!isSettled) {
      const blocker = settled.find((placed) => rectsOverlap(rect, placed.rect));
      if (blocker === undefined) {
        isSettled = true;
      } else {
        rect = shiftedRightOf(rect, blocker.rect);
      }
    }
    const placed = { id: card.id, rect };
    settled.push(placed);
    if (rect.col !== card.rect.col) {
      moved.push(placed);
    }
  }
  return [moving, ...moved];
}
