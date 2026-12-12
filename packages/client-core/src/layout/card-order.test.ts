import { cardIdSchema } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import {
  cardsByRecentUse,
  cardsInPositionOrder,
  cardsInReadingOrder,
  topCardAt,
} from './card-order.ts';
import { blankCardAt } from './testing.ts';

const SIZE = { w: 100, h: 100 };

const left = blankCardAt('left', { x: 0, y: 300, ...SIZE });
const leftAbove = blankCardAt('left-above', { x: 30, y: 0, ...SIZE });
const middle = blankCardAt('middle', { x: 400, y: 100, ...SIZE });
const right = blankCardAt('right', { x: 900, y: 0, ...SIZE });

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

describe('一点下面最上面那张卡（需求 0186、0191）', () => {
  const bottom = blankCardAt('bottom', { x: 0, y: 0, w: 200, h: 200 }, 1);
  const top = blankCardAt('top', { x: 100, y: 100, w: 200, h: 200 }, 3);
  const between = blankCardAt('between', { x: 150, y: 150, w: 200, h: 200 }, 2);
  const cards = [bottom, top, between];

  test('叠着的看 z，最上面那张；只压着一张的就是它；空处没有', () => {
    expect(topCardAt(cards, { x: 160, y: 160 })?.id).toBe(top.id);
    expect(topCardAt(cards, { x: 50, y: 50 })?.id).toBe(bottom.id);
    expect(topCardAt(cards, { x: 1000, y: 1000 })).toBeUndefined();
  });

  test('不算 except 那张（拖着的卡不当自己的落点）', () => {
    expect(topCardAt(cards, { x: 160, y: 160 }, top.id)?.id).toBe(between.id);
  });
});
