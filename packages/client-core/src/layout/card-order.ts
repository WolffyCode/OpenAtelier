import type { CardId } from '@openatelier/sdk';
import type { CardState } from '../models/canvas-state.ts';
import { isPointInRect, type WorldPoint } from './world.ts';

// 卡的先后（设计第 3.3、3.6 节）：无限画布上卡没有先后了，⌘[ ⌘] 按位置排，⌘E 找卡片按最近用过的排；叠着的谁在上面看 z

// 左边差不多齐（这么近以内）的算同一列
const SAME_COLUMN_PX = 40;

/** 按位置的顺序（⌘[ ⌘] 用，需求 0186）：从左到右；左边差不多齐的算同一列，同一列从上到下。 */
export function cardsInPositionOrder(cards: readonly CardState[]): CardState[] {
  const byLeft = cards.toSorted((first, second) => first.rect.x - second.rect.x);
  const columns: CardState[][] = [];
  for (const card of byLeft) {
    const column = columns.at(-1);
    const columnLeft = column?.[0]?.rect.x;
    const isSameColumn =
      column !== undefined &&
      columnLeft !== undefined &&
      card.rect.x - columnLeft <= SAME_COLUMN_PX;
    if (isSameColumn) {
      column.push(card);
    } else {
      columns.push([card]);
    }
  }
  return columns.flatMap((column) =>
    column.toSorted((first, second) => first.rect.y - second.rect.y),
  );
}

/**
 * 找卡片的顺序（⌘E，需求 0191）：最近用过的在前（`recent` 是最近用过的卡，最近的在最前），没用过的接在后面、按位置排。
 * 所以第一张是此刻选中的，第二张是上一张，⌘E ↩ 就是回到上一张。
 */
export function cardsByRecentUse(
  cards: readonly CardState[],
  recent: readonly CardId[],
): CardState[] {
  const used = recent.flatMap((cardId) => cards.filter((card) => card.id === cardId));
  const usedIds = new Set(used.map((card) => card.id));
  const rest = cardsInPositionOrder(cards.filter((card) => !usedIds.has(card.id)));
  return [...used, ...rest];
}

/** 世界里一点下面最上面那张卡（`except` 那张不算）：叠着的卡看 `z`。拖卡、拖页签找落点，小地图上点卡都用它。 */
export function topCardAt(
  cards: readonly CardState[],
  point: WorldPoint,
  except?: CardId,
): CardState | undefined {
  return cards
    .filter((card) => card.id !== except && isPointInRect(point, card.rect))
    .reduce<CardState | undefined>(
      (top, card) => (top === undefined || card.z > top.z ? card : top),
      undefined,
    );
}
