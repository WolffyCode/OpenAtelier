import { cardIdSchema, tabIdSchema, type CardState } from '@openatelier/client-core';
import { describe, expect, test } from 'vitest';
import { cardIdsInView, cardIdsToDraw, isSameIds } from './visible-cards.ts';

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

const VIEWPORT = { x: 0, y: 0, w: 1000, h: 800 };
const inside = cardAt('inside', 100, 100);
const nearRight = cardAt('near-right', 1100, 100);
const nearBelow = cardAt('near-below', 100, 900);
const farAway = cardAt('far', 5000, -4000);
const cards = [inside, nearRight, nearBelow, farAway];

describe('只画眼前的卡（需求 0186）', () => {
  test('露在视口里的只有视口里那几张', () => {
    expect(cardIdsInView(cards, VIEWPORT)).toEqual([inside.id]);
  });

  test('要画的：视口四周外扩 1/4 屏里的都画，横竖两个方向都算；远处的不画', () => {
    expect(cardIdsToDraw(cards, VIEWPORT, new Set())).toEqual([
      inside.id,
      nearRight.id,
      nearBelow.id,
    ]);
  });

  test('一直要画的卡在远处也画', () => {
    expect(cardIdsToDraw(cards, VIEWPORT, new Set([farAway.id]))).toContain(farAway.id);
  });

  test('两组 id 一样才算一样，顺序也要一样', () => {
    expect(isSameIds([inside.id, farAway.id], [inside.id, farAway.id])).toBe(true);
    expect(isSameIds([inside.id, farAway.id], [farAway.id, inside.id])).toBe(false);
    expect(isSameIds([inside.id], [])).toBe(false);
  });
});
