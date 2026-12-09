import { describe, expect, test } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import type { CardState } from '../models/canvas-state.ts';
import { cardsByRecentUse, cardsInPositionOrder, cardsInReadingOrder } from './card-order.ts';

function cardAt(name: string, x: number, y: number): CardState {
  const tabId = tabIdSchema.parse(`tab_${name}`);
  return {
    id: cardIdSchema.parse(`card_${name}`),
    rect: { x, y, w: 100, h: 100 },
    z: 1,
    tabs: [{ id: tabId, kind: 'blank' }],
    activeTabId: tabId,
  };
}

const left = cardAt('left', 0, 300);
const leftAbove = cardAt('left-above', 30, 0);
const middle = cardAt('middle', 400, 100);
const right = cardAt('right', 900, 0);

describe('卡的先后（需求 0186、0191）', () => {
  test('按位置：从左到右；左边差 40 像素以内的算同一列，同一列从上到下', () => {
    expect(cardsInPositionOrder([right, middle, left, leftAbove]).map((card) => card.id)).toEqual([
      leftAbove.id,
      left.id,
      middle.id,
      right.id,
    ]);
  });

  test('阅读顺序：先上后下；顶边差 40 像素以内的算同一行，同一行从左到右', () => {
    expect(cardsInReadingOrder([right, middle, left, leftAbove]).map((card) => card.id)).toEqual([
      leftAbove.id,
      right.id,
      middle.id,
      left.id,
    ]);
  });

  test('找卡片：最近用过的在前、按用过的先后；没用过的接在后面按位置排；已经不在的卡跳过', () => {
    const gone = cardIdSchema.parse('card_gone');
    const ordered = cardsByRecentUse([left, leftAbove, middle, right], [middle.id, gone, right.id]);
    expect(ordered.map((card) => card.id)).toEqual([middle.id, right.id, leftAbove.id, left.id]);
  });
});
