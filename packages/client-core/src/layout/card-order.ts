import type { CardId } from '@openatelier/sdk';
import type { CardState } from '../models/canvas-state.ts';
import { isPointInRect, type WorldPoint } from './world.ts';

// 卡的先后（设计第 3.3、3.6 节）：无限画布上卡没有先后了，⌘[ ⌘] 按位置排，排成网格按阅读顺序，⌘E 找卡片按最近用过的排；叠着的谁在上面看 z

// 左边（排阅读顺序时是顶边）差这么近以内的算同一列（同一行）
const SAME_BAND_PX = 40;

type Axis = 'x' | 'y';

/**
 * 先按 `across` 分成一条条带（列或行）：这个方向上跟带里第一张差不多齐的算同一条；带从小到大排，带里按另一个方向排。
 */
function bandedOrder(cards: readonly CardState[], across: Axis): CardState[] {
  const along: Axis = across === 'x' ? 'y' : 'x';
  const sorted = cards.toSorted((first, second) => first.rect[across] - second.rect[across]);
  const bands: CardState[][] = [];
  for (const card of sorted) {
    const band = bands.at(-1);
    const bandStart = band?.[0]?.rect[across];
    const isSameBand =
      band !== undefined &&
      bandStart !== undefined &&
      card.rect[across] - bandStart <= SAME_BAND_PX;
    if (isSameBand) {
      band.push(card);
    } else {
      bands.push([card]);
    }
  }
  return bands.flatMap((band) =>
    band.toSorted((first, second) => first.rect[along] - second.rect[along]),
  );
}

/** 按位置的顺序（⌘[ ⌘] 用，需求 0186）：从左到右；左边差不多齐的算同一列，同一列从上到下。 */
export function cardsInPositionOrder(cards: readonly CardState[]): CardState[] {
  return bandedOrder(cards, 'x');
}

/** 阅读顺序（排成网格用，需求 0194）：先上后下；顶边差不多齐的算同一行，同一行从左到右。 */
export function cardsInReadingOrder(cards: readonly CardState[]): CardState[] {
  return bandedOrder(cards, 'y');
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
