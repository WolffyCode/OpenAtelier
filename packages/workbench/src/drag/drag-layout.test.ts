import {
  cardIdSchema,
  tabIdSchema,
  type CardState,
  type DropZone,
  type GridRect,
  type InsertSide,
} from '@openatelier/client-core';
import { describe, expect, test } from 'vitest';
import { DragLayout } from './drag-layout.ts';
import { liftedCards } from './drop-targets.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;

function card(name: string, rect: GridRect): CardState {
  const tabId = tabIdSchema.parse(`tab_${name}`);
  return {
    id: cardIdSchema.parse(`card_${name}`),
    status: 'normal',
    rect,
    tabs: [{ id: tabId, ...NOTE }],
    activeTabId: tabId,
  };
}

function seam(name: string, side: InsertSide): Extract<DropZone, { kind: 'insert' }> {
  return { kind: 'insert', cardId: cardIdSchema.parse(`card_${name}`), side, isOnHeader: true };
}

/** 眼前每张卡的左上角，按名字。 */
function corners(cards: readonly CardState[]): Record<string, string> {
  return Object.fromEntries(
    cards.flatMap((each) =>
      each.status === 'floating'
        ? []
        : [[each.id.replace('card_', ''), `${String(each.rect.col)},${String(each.rect.row)}`]],
    ),
  );
}

// 第一排 A、B、C 挨着，第二排一张 D
const A = card('a', { col: 0, row: 0, w: 8, h: 6 });
const B = card('b', { col: 8, row: 0, w: 8, h: 6 });
const C = card('c', { col: 16, row: 0, w: 8, h: 6 });
const D = card('d', { col: 0, row: 8, w: 8, h: 6 });
const MODEL = [A, B, C, D];

/** 拿起 `moving` 这张卡的拖动。 */
function liftOf(moving: CardState): DragLayout {
  const size =
    moving.status === 'floating' ? { w: 4, h: 3 } : { w: moving.rect.w, h: moving.rect.h };
  return new DragLayout({
    model: MODEL,
    base: liftedCards(MODEL, moving),
    dragged: { id: moving.id, size },
  });
}

describe('拖动中别的卡画在哪', () => {
  test('拿起来时别的卡都在原处，拿起的那块空着：拖动中不预先补位', () => {
    const layout = liftOf(B);
    expect(corners(layout.displayed)).toEqual({ a: '0,0', c: '16,0', d: '0,8' });
    expect(layout.pushedRects().size).toBe(0);
  });

  test('让出空位：别的卡画到插进去以后的位置，原来那排的补位也在里面', () => {
    const layout = liftOf(B);
    const landing = layout.landingOf(seam('d', 'left'));
    if (landing === undefined) {
      throw new Error('插不进去');
    }
    layout.setSlot({ landing, zone: seam('d', 'left') });
    expect(landing.rect).toEqual({ col: 0, row: 8, w: 8, h: 6 });
    expect(corners(layout.displayed)).toEqual({ a: '0,0', c: '8,0', d: '8,8' });
    expect([...layout.pushedRects().keys()].map((id) => id.replace('card_', ''))).toEqual([
      'c',
      'd',
    ]);
  });

  test('收回空位：别的卡回到原处', () => {
    const layout = liftOf(B);
    const landing = layout.landingOf(seam('d', 'left'));
    if (landing === undefined) {
      throw new Error('插不进去');
    }
    layout.setSlot({ landing, zone: seam('d', 'left') });
    layout.setSlot(undefined);
    expect(corners(layout.displayed)).toEqual({ a: '0,0', c: '16,0', d: '0,8' });
    expect(layout.openSlot).toBeUndefined();
  });
});

describe('同一个空位', () => {
  test('拖着第二排的 D：挨着的 A 的右缝和 B 的左缝落点一样，是同一个空位', () => {
    const layout = liftOf(D);
    const rightOfA = layout.landingOf(seam('a', 'right'));
    const leftOfB = layout.landingOf(seam('b', 'left'));
    expect(rightOfA?.key).toBe(leftOfB?.key);
    expect(rightOfA?.rect).toEqual(leftOfB?.rect);
  });

  test('左右插入和上下插入落点相同也不算同一个：让位的方向不一样', () => {
    const layout = liftOf(D);
    expect(layout.landingOf(seam('a', 'right'))?.key).not.toBe(
      layout.landingOf(seam('b', 'top'))?.key,
    );
  });

  test('插不进去的缝没有落点', () => {
    const tall = card('t', { col: 30, row: 0, w: 8, h: 12 });
    const layout = new DragLayout({
      model: [...MODEL, tall],
      base: liftedCards([...MODEL, tall], D),
      dragged: { id: D.id, size: { w: 8, h: 6 } },
    });
    expect(layout.landingOf(seam('t', 'bottom'))).toBeUndefined();
  });
});
