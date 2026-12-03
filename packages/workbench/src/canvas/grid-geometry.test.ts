import { createCardId, createTabId, type CardState, type GridRect } from '@openatelier/client-core';
import { describe, expect, test } from 'vitest';
import {
  CARD_GAP,
  cellAtPoint,
  cellNearestToCardCorner,
  columnAtScroll,
  gridLineNearPoint,
  GRID_PAD,
  measureGrid,
  rectToPixels,
} from './grid-geometry.ts';
import { visibleScrollCardIds } from './visible-cards.ts';

// 一列 30 像素、一行 40 像素：一屏 32 列 × 16 行，画布区 964 × 648
const METRICS = { colPx: 30, rowPx: 40 };

function card(rect: GridRect, isPinned = false): CardState {
  const tabId = createTabId();
  return {
    id: createCardId(),
    rect,
    isPinned,
    tabs: [{ id: tabId, component: 'openatelier.test/note', params: {} }],
    activeTabId: tabId,
  };
}

describe('按画布区的大小分格', () => {
  test('一屏正好 32 列、16 行，四周留半个间距', () => {
    expect(measureGrid(32 * 30 + CARD_GAP, 16 * 40 + CARD_GAP)).toEqual(METRICS);
    expect(GRID_PAD).toBe(CARD_GAP / 2);
  });

  test('画布区还没量出来（宽高是 0）时，格子不会变成 0 或者负数', () => {
    expect(measureGrid(0, 0)).toEqual({ colPx: 1, rowPx: 1 });
  });
});

describe('网格位置换成像素', () => {
  test('卡片四周各扣掉半个间距，相邻两张卡之间正好隔一个间距', () => {
    const first = rectToPixels({ col: 0, row: 0, w: 6, h: 4 }, METRICS);
    expect(first).toEqual({ left: 8, top: 8, width: 6 * 30 - 8, height: 4 * 40 - 8 });
    const second = rectToPixels({ col: 6, row: 0, w: 2, h: 4 }, METRICS);
    expect(second.left - (first.left + first.width)).toBe(CARD_GAP);
  });
});

describe('像素位置换成网格', () => {
  test('落在哪一格：列不小于 0，行夹在画布里', () => {
    expect(cellAtPoint(8 + 30, 8 + 40, METRICS)).toEqual({ col: 1, row: 1 });
    expect(cellAtPoint(-100, -100, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellAtPoint(1000, 10_000, METRICS)).toEqual({ col: 33, row: 15 });
  });

  test('卡片左上角取最近的那一格：半格以内不动，超过半格才跳到下一格', () => {
    expect(cellNearestToCardCorner(8, 8, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellNearestToCardCorner(8 + 14, 8 + 19, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellNearestToCardCorner(8 + 16, 8 + 21, METRICS)).toEqual({ col: 1, row: 1 });
  });

  test('缩放时吸到最近的网格线', () => {
    expect(gridLineNearPoint(4 + 2 * 30 + 4, 4 + 3 * 40 - 4, METRICS)).toEqual({ col: 2, row: 3 });
  });

  test('滚动了多少像素就是第几列', () => {
    expect(columnAtScroll(0, METRICS)).toBe(0);
    expect(columnAtScroll(14, METRICS)).toBe(0);
    expect(columnAtScroll(16, METRICS)).toBe(1);
    expect(columnAtScroll(-20, METRICS)).toBe(0);
  });
});

describe('哪些卡要挂视图', () => {
  const view = { firstCol: 10, colCount: 32 };

  test('视口里的卡算露着；视口两边各多算 4 列，卡片快滚进来时视图已经挂好', () => {
    const inside = card({ col: 12, row: 0, w: 6, h: 6 });
    const justLeft = card({ col: 3, row: 0, w: 4, h: 6 });
    const farLeft = card({ col: 0, row: 0, w: 2, h: 6 });
    const justRight = card({ col: 45, row: 0, w: 4, h: 6 });
    const farRight = card({ col: 50, row: 0, w: 4, h: 6 });
    expect(visibleScrollCardIds([inside, justLeft, farLeft, justRight, farRight], view)).toEqual([
      inside.id,
      justLeft.id,
      justRight.id,
    ]);
  });

  test('固定的卡不在这里算：它们的暂停、恢复由运行时自己管', () => {
    const pinned = card({ col: 0, row: 0, w: 6, h: 6 }, true);
    expect(visibleScrollCardIds([pinned], view)).toEqual([]);
  });
});
