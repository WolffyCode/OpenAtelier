import { MIN_CARD_SIZE, type CardId } from '@openatelier/sdk';
import {
  clampBetween,
  isSameGridRect,
  VISIBLE_COLS,
  type GridCell,
  type GridRect,
  type ResizeEdge,
} from '../layout/grid.ts';
import { clampResize } from '../layout/placement.ts';
import { pushAside, pushLeftAside, type PlacedCard, type PushResult } from '../layout/push.ts';
import { cardsBesides, type CardState, type GridPlacement } from './canvas-state.ts';

// 占网格的卡换位置、换大小时同一层的卡怎么让：画布模型的命令和界面上的实时预览都走这里，
// 两边算出来的才一样，松手时被挤开的卡不会再跳一下。

/** 一张占网格的卡要换到 `rect`：整张挪过去（`move`），还是拖一条边或一个角缩放过去（`resize`）。 */
export interface GridChange {
  readonly kind: 'move' | 'resize';
  readonly rect: GridRect;
}

/** 缩放一步：拖的是哪条边或哪个角，想把它拖到哪个网格线交点。 */
export interface GridResize {
  readonly edge: ResizeEdge;
  /** `col` 是第几列左边那条竖线，`row` 是第几行上边那条横线；只看被拖方向的那一维。 */
  readonly target: GridCell;
}

/** 挤占时要知道的一张占网格的卡：哪一层、在哪。拖出页签时还没建出来的新卡也这样描述。 */
export type LayerCard = GridPlacement & { readonly id: CardId };

/** 左右两条边里往哪边伸。 */
type HorizontalSide = 'left' | 'right';

// 拖角时上下那一半照旧碰到邻居就停：画布只有 16 行，上下没地方挤
const VERTICAL_PART_OF: Readonly<Record<ResizeEdge, 'n' | 's' | undefined>> = {
  n: 'n',
  s: 's',
  e: undefined,
  w: undefined,
  ne: 'n',
  nw: 'n',
  se: 's',
  sw: 's',
};

/** 同一层里别的卡在 `pushed` 之后的位置：没被动到的原样留着。 */
function afterPush(others: readonly PlacedCard[], pushed: PushResult): PlacedCard[] {
  const rectById = new Map(pushed.map((placed) => [placed.id, placed.rect]));
  return others.map((other) => ({ id: other.id, rect: rectById.get(other.id) ?? other.rect }));
}

/**
 * 缩放时同层怎么让：左边伸出去的那一截往左顶（顶到墙就缩），再按最后的大小往右挤。
 * 界面一次只拖一条边，左右不会同时伸；命令是公开的，两边都伸时也按这个顺序算。
 */
function pushedByResize(
  from: GridRect,
  moving: PlacedCard,
  others: readonly PlacedCard[],
): PushResult | undefined {
  const { rect } = moving;
  if (rect.col >= from.col) {
    return pushAside([moving], others);
  }
  const leftPart = { ...rect, w: Math.min(from.col + from.w, rect.col + rect.w) - rect.col };
  const pushedLeft = pushLeftAside({ id: moving.id, rect: leftPart }, others);
  if (pushedLeft === undefined) {
    return undefined;
  }
  const afterLeft = afterPush(others, pushedLeft);
  const afterRight = afterPush(afterLeft, pushAside([moving], afterLeft));
  const changed = afterRight.filter((placed, index) => {
    const before = others[index]?.rect;
    return before === undefined || !isSameGridRect(before, placed.rect);
  });
  return [moving, ...changed];
}

/**
 * 一张占网格的卡换到 `change.rect` 时，同一层的卡怎么让：挪动、往右伸时压住的卡向右连锁让开；
 * 往左伸时向左连锁顶，顶到画布左边就在挡路的那一串里由近到远缩小宽度。
 *
 * @returns 位置或大小变了的卡，第一张是它自己；放不下时返回 `undefined`：往左那一串全缩到最小还压着，
 *   或者固定的卡（按屏幕算）有一张被挤出了画布区右边
 */
export function pushWithinLayer(
  cards: readonly CardState[],
  card: LayerCard,
  change: GridChange,
): PushResult | undefined {
  const moving = { id: card.id, rect: change.rect };
  const others = cardsBesides(cards, card);
  const pushed =
    change.kind === 'resize'
      ? pushedByResize(card.rect, moving, others)
      : pushAside([moving], others);
  // 固定的卡按屏幕算，挤出画布区右边就看不见了；普通卡所在的画布向右无限延伸
  const isPushedOffScreen =
    card.status === 'pinned' &&
    pushed?.some((placed) => placed.rect.col + placed.rect.w > VISIBLE_COLS) === true;
  return isPushedOffScreen ? undefined : pushed;
}

/**
 * 缩放时左边或右边最远能伸到哪条竖线（卡占 `rows` 那几行时）：从现在的位置往外逐列试挤占，
 * 第一列挤不下的前一列就是极限。普通卡往右总挤得下，返回 `Infinity`。
 */
function farthestLine(
  cards: readonly CardState[],
  card: LayerCard,
  reach: { readonly side: HorizontalSide; readonly rows: GridRect },
): number {
  const { col, w } = card.rect;
  const right = col + w;
  const { row, h } = reach.rows;
  const fits = (rect: GridRect): boolean =>
    pushWithinLayer(cards, card, { kind: 'resize', rect }) !== undefined;
  if (reach.side === 'left') {
    let line = col;
    while (line > 0 && fits({ col: line - 1, row, w: right - line + 1, h })) {
      line -= 1;
    }
    return line;
  }
  if (card.status === 'normal') {
    return Infinity;
  }
  let line = right;
  while (fits({ col, row, w: line + 1 - col, h })) {
    line += 1;
  }
  return line;
}

/**
 * 拖边或角缩放到 `resize.target` 时这张卡变成哪一块：上下不挤占，碰到同几列的邻居或画布上下边就停；
 * 左右挤占，伸到再伸就挤不下的那条线为止；不小于最小尺寸。拖角时先定上下，
 * 左右按变高变矮之后挡路的卡算。
 *
 * 结果交给 {@link pushWithinLayer}（`kind: 'resize'`）一定放得下。
 */
export function resizeOnGrid(
  cards: readonly CardState[],
  card: LayerCard,
  resize: GridResize,
): GridRect {
  const { edge, target } = resize;
  const verticalPart = VERTICAL_PART_OF[edge];
  const rows =
    verticalPart === undefined
      ? card.rect
      : clampResize({
          original: card.rect,
          edge: verticalPart,
          target,
          others: cardsBesides(cards, card).map((other) => other.rect),
          rightLimit: Infinity,
        });
  let left = card.rect.col;
  let right = card.rect.col + card.rect.w;
  if (edge.includes('w')) {
    const farthest = farthestLine(cards, card, { side: 'left', rows });
    left = clampBetween(target.col, farthest, right - MIN_CARD_SIZE.w);
  }
  if (edge.includes('e')) {
    const farthest = farthestLine(cards, card, { side: 'right', rows });
    right = clampBetween(target.col, left + MIN_CARD_SIZE.w, farthest);
  }
  return { col: left, row: rows.row, w: right - left, h: rows.h };
}
