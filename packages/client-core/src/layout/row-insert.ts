import { GRID_ROWS, type CardId, type GridSize } from '@openatelier/sdk';
import { isSameGridRect, type GridRect } from './grid.ts';
import { pushAside, type PlacedCard, type PushResult } from './push.ts';

// 拖着卡（或拖出来的页签）越过一张卡的远端时，插进那张卡所在的一排：
// 画布模型的命令和拖动中的预览都调这里，松手后的样子跟预览一模一样。

/** 插到目标卡的哪一边：前面是它左边，后面是它右边。 */
export type InsertSide = 'before' | 'after';

/** {@link insertIntoRow} 的输入。 */
export interface RowInsertion {
  /** 同一层别的卡，不含被拖的那张。 */
  readonly others: readonly PlacedCard[];
  /**
   * 被拖的东西插进去以后的 id 和大小，以及它原来占的位置：拖整张卡时是这张卡原来的位置；
   * 拖出来的页签是原卡的最后一个页签时，是原卡的位置（原卡会消失）；别的情况没有。
   */
  readonly dragged: {
    readonly id: CardId;
    readonly size: GridSize;
    readonly origin?: GridRect | undefined;
  };
  readonly targetId: CardId;
  readonly side: InsertSide;
}

/** 跟目标卡有一行以上重叠：算在它那一排里。 */
function sharesRows(rect: GridRect, band: GridRect): boolean {
  return rect.row < band.row + band.h && band.row < rect.row + rect.h;
}

function byColumnThenRow(first: PlacedCard, second: PlacedCard): number {
  return first.rect.col - second.rect.col || first.rect.row - second.rect.row;
}

// 被拖的卡插进去以后的大小和行：上边跟目标卡对齐，底边放不下就往上挪；列由调用方定
function draggedRectBy(target: GridRect, size: GridSize): GridRect {
  return { col: target.col, row: Math.max(0, Math.min(target.row, GRID_ROWS - size.h)), ...size };
}

/**
 * 被拖的卡原来就在这一排（`origin` 是它原来的位置）：这一排里从目标卡到它原来位置之间的这一段按新顺序重排，
 * 从这一段最左边那张原来的位置开始依次排过去，相邻两张之间的空隙照原样留（重叠的按 0 算）。
 */
function reorderedSpan(
  row: readonly PlacedCard[],
  origin: PlacedCard,
  insertion: RowInsertion,
): PlacedCard[] {
  const sequence = [...row, origin].toSorted(byColumnThenRow);
  const from = sequence.indexOf(origin);
  const to = sequence.findIndex((card) => card.id === insertion.targetId);
  const target = sequence[to];
  if (target === undefined) {
    return [];
  }
  const draggedRect = draggedRectBy(target.rect, insertion.dragged.size);
  const span = sequence.slice(Math.min(from, to), Math.max(from, to) + 1);
  const gaps = span
    .slice(1)
    .map((card, index) => {
      const previous = span[index]?.rect;
      return previous === undefined ? 0 : card.rect.col - (previous.col + previous.w);
    })
    .map((gap) => Math.max(0, gap));
  const rest = span.filter((card) => card !== origin);
  const targetIndex = rest.findIndex((card) => card.id === insertion.targetId);
  const insertAt = insertion.side === 'before' ? targetIndex : targetIndex + 1;
  const order = rest.toSpliced(insertAt, 0, origin);
  let col = span[0]?.rect.col ?? 0;
  return order.map((card, index) => {
    const rect = card === origin ? draggedRect : card.rect;
    const placed = { id: card.id, rect: { ...rect, col } };
    col += rect.w + (gaps[index] ?? 0);
    return placed;
  });
}

/**
 * 把被拖的卡插到目标卡的前面或后面。被拖的卡原来就在这一排时，从目标卡到它原来位置之间的卡依次往空出来的地方
 * 让一格，挨着的两张就是互换；被拖的卡来自别的排、或者是新卡时，这一排没有空位可补，插入点后面的卡往右让开。
 * 被拖的卡上边跟目标卡对齐。排完压到的同层卡往右连锁让开（{@link pushAside}）。
 *
 * @returns 位置变了的卡，第一张是被拖的；目标卡不在 `others` 里时返回 `undefined`
 */
export function insertIntoRow(insertion: RowInsertion): PushResult | undefined {
  const { others, dragged, targetId, side } = insertion;
  const target = others.find((card) => card.id === targetId);
  if (target === undefined) {
    return undefined;
  }
  const { origin } = dragged;
  const row = others.filter((card) => sharesRows(card.rect, target.rect));
  const insertCol = side === 'before' ? target.rect.col : target.rect.col + target.rect.w;
  const placed =
    origin !== undefined && sharesRows(origin, target.rect)
      ? reorderedSpan(row, { id: dragged.id, rect: origin }, insertion)
      : [{ id: dragged.id, rect: { ...draggedRectBy(target.rect, dragged.size), col: insertCol } }];
  const placedIds = new Set(placed.map((card) => card.id));
  const pushed = pushAside(
    placed,
    others.filter((card) => !placedIds.has(card.id)),
  );
  const before = new Map(others.map((card) => [card.id, card.rect]));
  const changed = pushed.filter((card) => {
    const rect = before.get(card.id);
    return card.id !== dragged.id && (rect === undefined || !isSameGridRect(rect, card.rect));
  });
  const draggedPlaced = pushed.find((card) => card.id === dragged.id);
  return draggedPlaced === undefined ? undefined : [draggedPlaced, ...changed];
}
