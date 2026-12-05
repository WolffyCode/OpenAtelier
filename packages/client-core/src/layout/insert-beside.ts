import { GRID_ROWS, type CardId, type GridSize } from '@openatelier/sdk';
import {
  clampBetween,
  isInsideCanvas,
  isSameGridRect,
  rectsOverlap,
  type GridRect,
} from './grid.ts';
import type { PlacedCard, PushResult } from './push.ts';

// 拖着卡（或拖出来的页签）停在一张卡四条边的缝上时，插到那一边（需求 0013）：
// 画布模型的命令和拖动中的预览都调这里，松手后的样子跟预览一模一样。

/** 插到目标卡的哪一边。 */
export type InsertSide = 'left' | 'right' | 'top' | 'bottom';

/** {@link insertBeside} 的输入。 */
export interface BesideInsertion {
  /** 同一层别的卡（已经按 {@link closeGap} 补过空位），不含被拖的那张。 */
  readonly others: readonly PlacedCard[];
  /** 被拖的东西插进去以后的 id 和大小。 */
  readonly dragged: { readonly id: CardId; readonly size: GridSize };
  readonly targetId: CardId;
  readonly side: InsertSide;
}

const MAX_SETTLE_STEPS = 1000;

/** 跟某张卡有一行以上重叠：算在它那一排里。 */
function sharesRows(first: GridRect, second: GridRect): boolean {
  return first.row < second.row + second.h && second.row < first.row + first.h;
}

/** 跟某张卡有一列以上重叠：算在它那一列里。 */
function sharesColumns(first: GridRect, second: GridRect): boolean {
  return first.col < second.col + second.w && second.col < first.col + first.w;
}

/**
 * 拿走一张卡以后：它右边紧挨着、跟它同一排的卡（以及再紧挨着它们的，一串）往左补上它的宽度，
 * 跟 iPhone 主屏拿走一个图标、后面的往前补一样。隔着空地方的卡不动；补的时候会压到别的卡，整串都不动。
 *
 * @param others 同一层别的卡，不含拿走的那张
 * @returns 补完以后同一层别的卡（全部，位置变了的已经换成新位置）
 */
export function closeGap(others: readonly PlacedCard[], lifted: GridRect): PlacedCard[] {
  const chain: PlacedCard[] = [];
  let frontier: readonly GridRect[] = [lifted];
  while (frontier.length > 0) {
    const edges = frontier;
    const next = others.filter(
      (card) =>
        !chain.includes(card) &&
        sharesRows(card.rect, lifted) &&
        edges.some((edge) => card.rect.col === edge.col + edge.w && sharesRows(card.rect, edge)),
    );
    chain.push(...next);
    frontier = next.map((card) => card.rect);
  }
  if (chain.length === 0) {
    return [...others];
  }
  const rest = others.filter((card) => !chain.includes(card));
  const shifted = chain.map((card) => ({
    id: card.id,
    rect: { ...card.rect, col: card.rect.col - lifted.w },
  }));
  const isBlocked = shifted.some(
    (card) => card.rect.col < 0 || rest.some((other) => rectsOverlap(card.rect, other.rect)),
  );
  return isBlocked ? [...others] : [...rest, ...shifted];
}

/** 下面放不放得下：目标卡的底边加上被拖的东西的高不超过画布底边。放不下就没有下边那道缝。 */
export function canInsertBelow(target: GridRect, size: GridSize): boolean {
  return target.row + target.h + size.h <= GRID_ROWS;
}

/**
 * 被拖的卡放在哪：那一边本来空着放得下就直接放，谁都不挤；放不下就放在目标卡原来的位置，让目标卡让开。
 * 左右插入上边跟目标卡对齐（底边放不下往上挪），上下插入左边跟目标卡对齐。
 */
function placedBeside(insertion: BesideInsertion, target: GridRect): GridRect {
  const { others, dragged, side } = insertion;
  const { w, h } = dragged.size;
  const isFree = (rect: GridRect): boolean =>
    isInsideCanvas(rect) && !others.some((other) => rectsOverlap(other.rect, rect));
  if (side === 'left' || side === 'right') {
    const row = clampBetween(target.row, 0, GRID_ROWS - h);
    if (side === 'right') {
      return { col: target.col + target.w, row, w, h };
    }
    const outside = { col: target.col - w, row, w, h };
    return isFree(outside) ? outside : { ...outside, col: target.col };
  }
  if (side === 'bottom') {
    return { col: target.col, row: target.row + target.h, w, h };
  }
  const above = { col: target.col, row: target.row - h, w, h };
  return isFree(above) ? above : { ...above, row: clampBetween(target.row, 0, GRID_ROWS - h) };
}

/**
 * 一张被压到的卡让开：上下插入时，跟被拖的卡同一列、在压它的卡下面的，往下让到压不着；
 * 16 行里放不下、或者左右插入时，往右让到压不着。
 */
function makeWay(
  card: GridRect,
  settled: readonly GridRect[],
  rule: { readonly isVertical: boolean; readonly column: GridRect },
): GridRect {
  const blockers = settled.filter((each) => rectsOverlap(each, card));
  const isBelowBlockers = blockers.every((blocker) => blocker.row <= card.row);
  if (rule.isVertical && sharesColumns(card, rule.column) && isBelowBlockers) {
    const top = Math.max(...blockers.map((blocker) => blocker.row + blocker.h));
    const lowered = { ...card, row: top };
    if (top + card.h <= GRID_ROWS && !settled.some((each) => rectsOverlap(each, lowered))) {
      return lowered;
    }
  }
  let rect = card;
  for (let step = 0; step < MAX_SETTLE_STEPS; step++) {
    const right = settled.filter((each) => rectsOverlap(each, rect));
    if (right.length === 0) {
      return rect;
    }
    rect = { ...rect, col: Math.max(...right.map((each) => each.col + each.w)) };
  }
  return rect;
}

/**
 * 把被拖的东西插到目标卡的 `side` 那一边（规则见 {@link placedBeside}、{@link makeWay}），压到的卡连锁让开，
 * 同一层的卡始终不重叠。
 *
 * @returns 位置变了的卡，第一张是被拖的；目标卡不在 `others` 里、或者插到下边却放不下时返回 `undefined`
 */
export function insertBeside(insertion: BesideInsertion): PushResult | undefined {
  const { others, dragged, targetId, side } = insertion;
  const target = others.find((card) => card.id === targetId)?.rect;
  if (target === undefined || (side === 'bottom' && !canInsertBelow(target, dragged.size))) {
    return undefined;
  }
  const placed = placedBeside(insertion, target);
  const rule = { isVertical: side === 'top' || side === 'bottom', column: placed };
  const settled: GridRect[] = [placed];
  const rectById = new Map(others.map((card) => [card.id, card.rect]));
  for (let step = 0; step < MAX_SETTLE_STEPS; step++) {
    // 每次挑压着的卡里最靠左上的那张让开：让开以后它可能又压到别的卡，下一轮再挑
    const victim = others
      .filter((card) => {
        const rect = rectById.get(card.id) ?? card.rect;
        return !settled.includes(rect) && settled.some((each) => rectsOverlap(each, rect));
      })
      .map((card) => ({ id: card.id, rect: rectById.get(card.id) ?? card.rect }))
      .toSorted(
        (first, second) => first.rect.col - second.rect.col || first.rect.row - second.rect.row,
      )[0];
    if (victim === undefined) {
      break;
    }
    const moved = makeWay(victim.rect, settled, rule);
    rectById.set(victim.id, moved);
    settled.push(moved);
  }
  const changed = others.flatMap((card) => {
    const rect = rectById.get(card.id) ?? card.rect;
    return isSameGridRect(rect, card.rect) ? [] : [{ id: card.id, rect }];
  });
  return [{ id: dragged.id, rect: placed }, ...changed];
}
