import { MIN_CARD_SIZE, type CardId } from '@openatelier/sdk';
import { rectsOverlap, type GridRect } from './grid.ts';

/** 挤占时要摆的一张卡。 */
export interface PlacedCard {
  readonly id: CardId;
  readonly rect: GridRect;
}

/** {@link pushAside} 的结果：所有位置变了的卡，包含先摆好的那几张。 */
export type PushResult = readonly PlacedCard[];

// 按列从左到右处理：先被推的卡去推更右边的卡，不会来回推，也不会推两次
function byColumn(first: PlacedCard, second: PlacedCard): number {
  return first.rect.col - second.rect.col;
}

function shiftedRightOf(rect: GridRect, blocker: GridRect): GridRect {
  return { ...rect, col: blocker.col + blocker.w };
}

/**
 * 先把 `placed` 里的卡摆好（拖着的那张；插进一排时是这一排重排后的几张），被它们压住的卡一律向右让开，
 * 让到刚好不重叠为止；被让开的卡又压住了更右边的卡，就连锁让下去。画布向右无限延伸，所以总能放下。
 *
 * 只放同一层的卡：普通卡挤普通卡、固定卡挤固定卡，悬浮的卡不参与，调用方不要混进 `others`。
 * `placed` 里的卡彼此不能重叠，`others` 里不要再放它们。
 * @returns 位置变了的卡：先是 `placed` 里的全部，再是被让开的
 */
export function pushAside(
  placed: readonly PlacedCard[],
  others: readonly PlacedCard[],
): PushResult {
  const settled: PlacedCard[] = [...placed];
  const waiting = others.toSorted(byColumn);
  const moved: PlacedCard[] = [];
  for (const card of waiting) {
    let rect = card.rect;
    // 已经摆好的卡里，凡是压住它的，就把它推到那张卡右边；推完可能又压住下一张，所以要再扫一遍
    let isSettled = false;
    while (!isSettled) {
      const blocker = settled.find((each) => rectsOverlap(rect, each.rect));
      if (blocker === undefined) {
        isSettled = true;
      } else {
        rect = shiftedRightOf(rect, blocker.rect);
      }
    }
    const settledCard = { id: card.id, rect };
    settled.push(settledCard);
    if (rect.col !== card.rect.col) {
      moved.push(settledCard);
    }
  }
  return [...placed, ...moved];
}

// 向左挤从右往左处理：先让离被拖的卡最近的那张让开，它再去顶更左边的
function byColumnDesc(first: PlacedCard, second: PlacedCard): number {
  return second.rect.col - first.rect.col;
}

function shiftedLeftOf(rect: GridRect, blocker: GridRect): GridRect {
  return { ...rect, col: blocker.col - rect.w };
}

/** 宽度缩了的卡右边界不动，从原来的右边界往左量。 */
function narrowedTo(rect: GridRect, width: number): GridRect {
  return { ...rect, col: rect.col + rect.w - width, w: width };
}

/** 向左摆一轮的结果：都放下了；或者有卡被顶出了画布左边，连同把它顶出去的那一串卡。 */
type LeftAttempt =
  | { readonly isPlaced: true; readonly moved: readonly PlacedCard[] }
  | { readonly isPlaced: false; readonly pushChain: readonly CardId[] };

/** 从被顶出墙的那张卡顺着「被谁顶的」找回被拖的卡：这一串由近到远排，不含被拖的卡。 */
function pushChainOf(
  outId: CardId,
  pusherById: ReadonlyMap<CardId, CardId>,
  movingId: CardId,
): CardId[] {
  const chain: CardId[] = [];
  let current: CardId | undefined = outId;
  while (current !== undefined && current !== movingId) {
    chain.unshift(current);
    current = pusherById.get(current);
  }
  return chain;
}

/** 按给定的宽度摆一轮：每张卡被压住就往左让，让到压不着为止。 */
function placedLeftOnce(
  moving: PlacedCard,
  waiting: readonly PlacedCard[],
  widthById: ReadonlyMap<CardId, number>,
): LeftAttempt {
  const settled: PlacedCard[] = [moving];
  const moved: PlacedCard[] = [];
  // 每张卡最后停在谁的左边：有卡出了墙时顺着它找回去，只有这一串卡缩了才腾得出地方
  const pusherById = new Map<CardId, CardId>();
  for (const card of waiting) {
    // 缩窄只给这一轮真被顶的卡：前几轮缩过、这一轮因为更近的卡缩了而不再挡路的，按原样留着
    const isBlocked = settled.some((placed) => rectsOverlap(card.rect, placed.rect));
    let rect = isBlocked ? narrowedTo(card.rect, widthById.get(card.id) ?? card.rect.w) : card.rect;
    let isSettled = false;
    while (!isSettled) {
      const blocker = settled.find((each) => rectsOverlap(rect, each.rect));
      if (blocker === undefined) {
        isSettled = true;
      } else {
        rect = shiftedLeftOf(rect, blocker.rect);
        pusherById.set(card.id, blocker.id);
      }
    }
    if (rect.col < 0) {
      return { isPlaced: false, pushChain: pushChainOf(card.id, pusherById, moving.id) };
    }
    const placed = { id: card.id, rect };
    settled.push(placed);
    if (rect.col !== card.rect.col || rect.w !== card.rect.w) {
      moved.push(placed);
    }
  }
  return { isPlaced: true, moved };
}

/**
 * 把一张卡的左边界扩到 `moving` 那么左，挡路的卡一律向左让开，连锁让下去。
 * 画布左边是墙：有卡被顶出墙时，在把它顶出去的那一串卡里由近到远逐张缩小宽度
 * （每张最小 {@link MIN_CARD_SIZE}.w 列），缩一列试一次，直到放得下。不挡路的卡一张都不动。
 *
 * 只放同一层的卡：普通卡挤普通卡、固定卡挤固定卡，悬浮的卡不参与，调用方不要混进 `others`。
 * @returns 位置或宽度变了的卡（含被拖的那张）；那一串全缩到最小还放不下时返回 `undefined`
 */
export function pushLeftAside(
  moving: PlacedCard,
  others: readonly PlacedCard[],
): PushResult | undefined {
  const waiting = others.toSorted(byColumnDesc);
  const widthById = new Map(waiting.map((card) => [card.id, card.rect.w]));
  for (;;) {
    const attempt = placedLeftOnce(moving, waiting, widthById);
    if (attempt.isPlaced) {
      return [moving, ...attempt.moved];
    }
    const shrinkableId = attempt.pushChain.find((id) => (widthById.get(id) ?? 0) > MIN_CARD_SIZE.w);
    if (shrinkableId === undefined) {
      return undefined;
    }
    widthById.set(shrinkableId, (widthById.get(shrinkableId) ?? 0) - 1);
  }
}
