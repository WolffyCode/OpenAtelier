import type { CardId } from '@openatelier/sdk';
import type { CardState } from '../models/canvas-state.ts';
import { cardsInPositionOrder, cardsInReadingOrder } from './card-order.ts';
import { slideToClear, type SlideSide } from './placement.ts';
import { CARD_GAP, rectsOverlap, type WorldRect } from './world.ts';

// 一键整理（需求 0194，设计第 3.6 节）：三种排法都保留每张卡的大小，只挪位置；算出来的是要挪的那些卡的新位置

/** 排成网格时一行最宽几屏。 */
const GRID_ROW_SCREENS = 1.6;
const SLIDE_SIDES: readonly SlideSide[] = ['right', 'bottom', 'left', 'top'];

/** 叠住的卡：跟别的卡有重叠的（状态栏「n 张叠着」数的就是它们）。 */
export function stackedCardIds(cards: readonly CardState[]): CardId[] {
  return cards
    .filter((card) => cards.some((other) => other !== card && rectsOverlap(card.rect, other.rect)))
    .map((card) => card.id);
}

function distanceMoved(from: WorldRect, to: WorldRect): number {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

/**
 * 解开叠住的卡：没叠住的卡一律不动，先摆上；叠住的按层序从下往上，跟已经摆好的卡叠住了的才挪，往右、下、左、上四个方向
 * 各找最近的空位（跟谁都留 12 像素缝），挑挪得最少的。挪开时要绕过没叠住的卡，不会挪到它身上把它也连累了。
 */
export function unstackedRects(cards: readonly CardState[]): Map<CardId, WorldRect> {
  const stackedIds = new Set(stackedCardIds(cards));
  const moved = new Map<CardId, WorldRect>();
  const placed = cards.filter((card) => !stackedIds.has(card.id)).map((card) => card.rect);
  const stacked = cards.filter((card) => stackedIds.has(card.id));
  for (const card of stacked.toSorted((first, second) => first.z - second.z)) {
    const isStillStacked = placed.some((rect) => rectsOverlap(card.rect, rect));
    if (!isStillStacked) {
      placed.push(card.rect);
      continue;
    }
    const spots = SLIDE_SIDES.map((side) => slideToClear(card.rect, placed, side));
    const nearest = spots.reduce((best, spot) =>
      distanceMoved(card.rect, spot) < distanceMoved(card.rect, best) ? spot : best,
    );
    moved.set(card.id, nearest);
    placed.push(nearest);
  }
  return moved;
}

/** 排成一行：按 ⌘] 的顺序（按位置）从左到右，顶边对齐第一张，间距 12，从第一张的左边起。 */
export function rowRects(cards: readonly CardState[]): Map<CardId, WorldRect> {
  const ordered = cardsInPositionOrder(cards);
  const [first] = ordered;
  const rects = new Map<CardId, WorldRect>();
  if (first === undefined) {
    return rects;
  }
  let x = first.rect.x;
  for (const card of ordered) {
    rects.set(card.id, { ...card.rect, x, y: first.rect.y });
    x += card.rect.w + CARD_GAP;
  }
  return rects;
}

/**
 * 排成网格：按阅读顺序（顶边差 40 像素以内的算同一行）一行行往下排，一行放不下（超过 1.6 屏宽）就换行，行高取这一行最高的卡，间距 12；
 * 从最左上那一点起。`screenWidth` 是一屏多宽（世界像素）。
 */
export function gridRects(
  cards: readonly CardState[],
  screenWidth: number,
): Map<CardId, WorldRect> {
  const ordered = cardsInReadingOrder(cards);
  const rects = new Map<CardId, WorldRect>();
  if (ordered.length === 0) {
    return rects;
  }
  const left = Math.min(...ordered.map((card) => card.rect.x));
  const maxRowWidth = screenWidth * GRID_ROW_SCREENS;
  let x = left;
  let y = Math.min(...ordered.map((card) => card.rect.y));
  let rowHeight = 0;
  for (const card of ordered) {
    const isRowFull = x > left && x + card.rect.w - left > maxRowWidth;
    if (isRowFull) {
      x = left;
      y += rowHeight + CARD_GAP;
      rowHeight = 0;
    }
    rects.set(card.id, { ...card.rect, x, y });
    x += card.rect.w + CARD_GAP;
    rowHeight = Math.max(rowHeight, card.rect.h);
  }
  return rects;
}
