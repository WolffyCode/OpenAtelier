import { describe, expect, test } from 'vitest';
import { floatCardState, gridCardState } from '../testing.tsx';
import {
  boxOfPixels,
  CARD_GAP,
  cellAtPoint,
  cellNearestToCardCorner,
  columnAtScroll,
  gridLineNearPoint,
  GRID_PAD,
  measureGrid,
  pixelsOfBox,
  rectNearPixels,
  rectToPixels,
} from './grid-geometry.ts';
import { visibleScrollCardIds } from './visible-cards.ts';

// 一列 30 像素、一行 40 像素：一屏 32 列 × 16 行，画布区再加四周各半个间距的边
const METRICS = { colPx: 30, rowPx: 40 };
const AREA = { width: 32 * 30 + CARD_GAP, height: 16 * 40 + CARD_GAP };
// 第 0 列、第 0 行的卡离画布区左上角的距离：画布四周的边加卡片自己扣掉的半个间距
const EDGE = GRID_PAD + CARD_GAP / 2;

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
    expect(first).toEqual({
      left: EDGE,
      top: EDGE,
      width: 6 * 30 - CARD_GAP,
      height: 4 * 40 - CARD_GAP,
    });
    const second = rectToPixels({ col: 6, row: 0, w: 2, h: 4 }, METRICS);
    expect(second.left - (first.left + first.width)).toBe(CARD_GAP);
  });
});

describe('像素位置换成网格', () => {
  test('落在哪一格：列不小于 0，行夹在画布里', () => {
    expect(cellAtPoint(EDGE + 30, EDGE + 40, METRICS)).toEqual({ col: 1, row: 1 });
    expect(cellAtPoint(-100, -100, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellAtPoint(1000, 10_000, METRICS)).toEqual({ col: 33, row: 15 });
  });

  test('卡片左上角取最近的那一格：半格以内不动，超过半格才跳到下一格', () => {
    expect(cellNearestToCardCorner(EDGE, EDGE, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellNearestToCardCorner(EDGE + 14, EDGE + 19, METRICS)).toEqual({ col: 0, row: 0 });
    expect(cellNearestToCardCorner(EDGE + 16, EDGE + 21, METRICS)).toEqual({ col: 1, row: 1 });
  });

  test('整块像素矩形吸到最近的网格位置：正好是网格换像素的反函数', () => {
    const rect = { col: 3, row: 2, w: 6, h: 4 };
    expect(rectNearPixels(rectToPixels(rect, METRICS), METRICS)).toEqual(rect);
  });

  test('缩放中拖出来的零碎像素，吸到最近的格线上', () => {
    const pixels = {
      left: EDGE + 3 * 30 + 11,
      top: EDGE + 2 * 40 - 13,
      width: 6 * 30 - CARD_GAP + 9,
      height: 4 * 40 - CARD_GAP - 7,
    };
    expect(rectNearPixels(pixels, METRICS)).toEqual({ col: 3, row: 2, w: 6, h: 4 });
  });

  test('缩放时吸到最近的网格线', () => {
    expect(gridLineNearPoint(GRID_PAD + 2 * 30 + 4, GRID_PAD + 3 * 40 - 4, METRICS)).toEqual({
      col: 2,
      row: 3,
    });
  });

  test('滚动了多少像素就是第几列', () => {
    expect(columnAtScroll(0, METRICS)).toBe(0);
    expect(columnAtScroll(14, METRICS)).toBe(0);
    expect(columnAtScroll(16, METRICS)).toBe(1);
    expect(columnAtScroll(-20, METRICS)).toBe(0);
  });
});

describe('悬浮卡的比例和像素', () => {
  test('比例换成像素：按画布区的宽高放大', () => {
    expect(pixelsOfBox({ left: 0.5, top: 0.25, width: 0.25, height: 0.5 }, AREA)).toEqual({
      left: AREA.width * 0.5,
      top: AREA.height * 0.25,
      width: AREA.width * 0.25,
      height: AREA.height * 0.5,
    });
  });

  test('像素换回比例：换过去再换回来还是原来那一块', () => {
    const pixels = { left: 120, top: 80, width: 300, height: 200 };
    expect(pixelsOfBox(boxOfPixels(pixels, AREA), AREA)).toEqual(pixels);
  });

  test('超出画布区的像素夹回去：四个数都落在 0～1，整张卡还在画布区里', () => {
    const box = boxOfPixels({ left: -50, top: 700, width: 2000, height: 100 }, AREA);
    expect(box).toEqual({
      left: 0,
      top: (AREA.height - 100) / AREA.height,
      width: 1,
      height: 100 / AREA.height,
    });
  });

  test('画布区还没量出来时不会除以 0', () => {
    expect(boxOfPixels({ left: 0, top: 0, width: 0, height: 0 }, { width: 0, height: 0 })).toEqual({
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
  });
});

describe('哪些卡要挂视图', () => {
  const view = { firstCol: 10, colCount: 32 };

  test('视口里的卡算露着；视口两边各多算 4 列，卡片快滚进来时视图已经挂好', () => {
    const inside = gridCardState({ col: 12, row: 0, w: 6, h: 6 });
    const justLeft = gridCardState({ col: 3, row: 0, w: 4, h: 6 });
    const farLeft = gridCardState({ col: 0, row: 0, w: 2, h: 6 });
    const justRight = gridCardState({ col: 45, row: 0, w: 4, h: 6 });
    const farRight = gridCardState({ col: 50, row: 0, w: 4, h: 6 });
    expect(visibleScrollCardIds([inside, justLeft, farLeft, justRight, farRight], view)).toEqual([
      inside.id,
      justLeft.id,
      justRight.id,
    ]);
  });

  test('固定的和悬浮的卡不在这里算：它们一直在屏幕上，暂停、恢复由运行时自己管', () => {
    const pinned = gridCardState({ col: 0, row: 0, w: 6, h: 6 }, 'pinned');
    const floating = floatCardState({ left: 0.1, top: 0.1, width: 0.2, height: 0.2 });
    expect(visibleScrollCardIds([pinned, floating], view)).toEqual([]);
  });
});
