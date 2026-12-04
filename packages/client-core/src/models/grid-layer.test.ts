import type { CardId } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { cardIdSchema, tabIdSchema } from '../ids.ts';
import type { GridRect } from '../layout/grid.ts';
import type { CardState } from './canvas-state.ts';
import { pushWithinLayer, resizeOnGrid } from './grid-layer.ts';

const NOTE = { kind: 'content', component: 'openatelier.test/note', params: {} } as const;

function cardId(name: string): CardId {
  return cardIdSchema.parse(`card_${name}`);
}

function gridCard(
  name: string,
  rect: GridRect,
  status: 'normal' | 'pinned' = 'normal',
): CardState & { readonly status: 'normal' | 'pinned'; readonly rect: GridRect } {
  const tab = { id: tabIdSchema.parse(`tab_${name}`), ...NOTE };
  return { id: cardId(name), status, rect, tabs: [tab], activeTabId: tab.id };
}

function colsAfter(pushed: ReturnType<typeof pushWithinLayer>): Record<string, string> {
  return Object.fromEntries(
    (pushed ?? []).map((placed) => [
      placed.id.replace('card_', ''),
      `${placed.rect.col}..${placed.rect.col + placed.rect.w}`,
    ]),
  );
}

describe('pushWithinLayer', () => {
  const far = gridCard('far', { col: 0, row: 0, w: 6, h: 6 });
  const near = gridCard('near', { col: 6, row: 0, w: 6, h: 6 });
  const grower = gridCard('grower', { col: 12, row: 0, w: 6, h: 6 });
  const after = gridCard('after', { col: 18, row: 0, w: 6, h: 6 });
  const cards = [far, near, grower, after];

  test('挪动时压住的同层卡往右让；别层的卡不动', () => {
    const pinned = gridCard('pinned', { col: 6, row: 0, w: 6, h: 6 }, 'pinned');
    const pushed = pushWithinLayer([...cards, pinned], far, {
      kind: 'move',
      rect: { col: 4, row: 0, w: 6, h: 6 },
    });
    expect(colsAfter(pushed)).toEqual({
      far: '4..10',
      near: '10..16',
      grower: '16..22',
      after: '22..28',
    });
  });

  test('缩放时左边往左伸：挡路的卡往左顶，顶到墙就缩；右边的卡不动', () => {
    const pushed = pushWithinLayer(cards, grower, {
      kind: 'resize',
      rect: { col: 8, row: 0, w: 10, h: 6 },
    });
    expect(colsAfter(pushed)).toEqual({ grower: '8..18', near: '4..8', far: '0..4' });
  });

  test('缩放时左右两边一起伸：左边那截往左顶（最左那张已经贴墙，近的那张缩窄），右边那截往右挤', () => {
    const pushed = pushWithinLayer(cards, grower, {
      kind: 'resize',
      rect: { col: 10, row: 0, w: 10, h: 6 },
    });
    expect(colsAfter(pushed)).toEqual({ grower: '10..20', near: '6..10', after: '20..26' });
  });

  test('左边全缩到最小还放不下时返回 undefined', () => {
    expect(
      pushWithinLayer(cards, grower, { kind: 'resize', rect: { col: 7, row: 0, w: 11, h: 6 } }),
    ).toBeUndefined();
  });

  test('固定的卡有一张被挤出画布区右边就返回 undefined', () => {
    const left = gridCard('left', { col: 0, row: 0, w: 8, h: 6 }, 'pinned');
    const right = gridCard('right', { col: 24, row: 0, w: 8, h: 6 }, 'pinned');
    expect(
      pushWithinLayer([left, right], left, { kind: 'move', rect: { col: 20, row: 0, w: 8, h: 6 } }),
    ).toBeUndefined();
    expect(
      pushWithinLayer([left, right], left, { kind: 'move', rect: { col: 16, row: 0, w: 8, h: 6 } }),
    ).toHaveLength(1);
  });
});

describe('resizeOnGrid', () => {
  test('往左拖到底：停在挡路的那一串都缩到最小的地方', () => {
    const far = gridCard('far', { col: 0, row: 0, w: 6, h: 6 });
    const near = gridCard('near', { col: 6, row: 0, w: 6, h: 6 });
    const grower = gridCard('grower', { col: 12, row: 0, w: 6, h: 6 });
    const rect = resizeOnGrid([far, near, grower], grower, {
      edge: 'w',
      target: { col: 0, row: 0 },
    });
    expect(rect).toEqual({ col: 8, row: 0, w: 10, h: 6 });
  });

  test('普通卡往右拖没有尽头；固定卡停在挤得下的最右边', () => {
    const card = gridCard('card', { col: 0, row: 0, w: 6, h: 6 });
    const neighbor = gridCard('neighbor', { col: 10, row: 0, w: 6, h: 6 });
    expect(
      resizeOnGrid([card, neighbor], card, { edge: 'e', target: { col: 40, row: 0 } }),
    ).toEqual({ col: 0, row: 0, w: 40, h: 6 });
    const pinned = gridCard('card', { col: 0, row: 0, w: 6, h: 6 }, 'pinned');
    const pinnedNeighbor = gridCard('neighbor', { col: 20, row: 0, w: 8, h: 6 }, 'pinned');
    expect(
      resizeOnGrid([pinned, pinnedNeighbor], pinned, { edge: 'e', target: { col: 40, row: 0 } }),
    ).toEqual({ col: 0, row: 0, w: 24, h: 6 });
  });

  test('上下不挤：碰到同几列的邻居就停', () => {
    const card = gridCard('card', { col: 0, row: 0, w: 6, h: 6 });
    const below = gridCard('below', { col: 2, row: 10, w: 6, h: 6 });
    expect(resizeOnGrid([card, below], card, { edge: 's', target: { col: 0, row: 16 } })).toEqual({
      col: 0,
      row: 0,
      w: 6,
      h: 10,
    });
  });

  test('拖角时先定上下，左右按变高之后挡路的卡算', () => {
    const card = gridCard('card', { col: 12, row: 0, w: 6, h: 4 });
    const lowLeft = gridCard('low', { col: 0, row: 6, w: 12, h: 4 });
    // 卡长到 8 行高以后，左下那张也挡路了，它最多缩到 4 列：左边最远到第 4 列
    const rect = resizeOnGrid([card, lowLeft], card, { edge: 'sw', target: { col: 0, row: 8 } });
    expect(rect).toEqual({ col: 4, row: 0, w: 14, h: 8 });
  });

  test('缩到最小尺寸就停', () => {
    const card = gridCard('card', { col: 4, row: 2, w: 8, h: 6 });
    expect(resizeOnGrid([card], card, { edge: 'w', target: { col: 20, row: 0 } })).toEqual({
      col: 8,
      row: 2,
      w: 4,
      h: 6,
    });
  });
});
