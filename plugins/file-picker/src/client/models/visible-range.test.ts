import { describe, expect, test } from 'vitest';
import {
  gridInView,
  LIST_ROW_HEIGHT,
  listRowsInView,
  scrollTopToRevealRow,
  TILE_HEIGHT,
  TILE_WIDTH,
} from './visible-range.ts';

const HUGE_DIRECTORY = 20_000;

describe('列表只画看得见的行', () => {
  test('行高 24，总高是行数乘行高', () => {
    expect(LIST_ROW_HEIGHT).toBe(24);
    const range = listRowsInView(HUGE_DIRECTORY, { scrollTop: 0, width: 600, height: 480 });
    expect(range.totalHeight).toBe(HUGE_DIRECTORY * 24);
  });

  test('在顶上时从第 0 行画到看得见的最后一行再多 8 行', () => {
    const range = listRowsInView(HUGE_DIRECTORY, { scrollTop: 0, width: 600, height: 480 });
    expect(range).toMatchObject({ first: 0, end: 20 + 8 });
  });

  test('滚到中间时上下各多画 8 行', () => {
    const range = listRowsInView(HUGE_DIRECTORY, { scrollTop: 2400, width: 600, height: 480 });
    expect(range).toMatchObject({ first: 100 - 8, end: 120 + 8 });
  });

  test('滚到底时画到最后一行为止', () => {
    const bottom = HUGE_DIRECTORY * 24 - 480;
    const range = listRowsInView(HUGE_DIRECTORY, { scrollTop: bottom, width: 600, height: 480 });
    expect(range.end).toBe(HUGE_DIRECTORY);
    expect(range.end - range.first).toBeLessThan(40);
  });

  test('没有行时什么都不画', () => {
    const range = listRowsInView(0, { scrollTop: 0, width: 600, height: 480 });
    expect(range).toEqual({ first: 0, end: 0, totalHeight: 0 });
  });
});

describe('图标只画看得见的格子', () => {
  test('格子 100 × 112，按宽度算一行放几格', () => {
    expect([TILE_WIDTH, TILE_HEIGHT]).toEqual([100, 112]);
    const grid = gridInView(HUGE_DIRECTORY, { scrollTop: 0, width: 650, height: 448 });
    expect(grid.columns).toBe(6);
    expect(grid.totalHeight).toBe(Math.ceil(HUGE_DIRECTORY / 6) * 112);
  });

  test('窗口窄到放不下一格时也放 1 格', () => {
    const grid = gridInView(3, { scrollTop: 0, width: 40, height: 448 });
    expect(grid.columns).toBe(1);
  });

  test('上下各多画 2 行，按格子算出要画的第一项和最后一项', () => {
    const grid = gridInView(HUGE_DIRECTORY, { scrollTop: 112 * 10, width: 600, height: 448 });
    expect(grid).toMatchObject({ firstItem: (10 - 2) * 6, endItem: (14 + 2) * 6 });
  });

  test('最后一行不满时画到最后一项为止', () => {
    const grid = gridInView(13, { scrollTop: 0, width: 600, height: 448 });
    expect(grid).toMatchObject({ firstItem: 0, endItem: 13 });
  });
});

describe('把某一行滚进视野', () => {
  const viewport = { scrollTop: 240, width: 600, height: 240 };

  test('已经整个看得见就不动', () => {
    expect(scrollTopToRevealRow({ index: 12, height: 24 }, viewport)).toBe(240);
  });

  test('在上面就贴顶', () => {
    expect(scrollTopToRevealRow({ index: 3, height: 24 }, viewport)).toBe(72);
  });

  test('在下面就贴底', () => {
    expect(scrollTopToRevealRow({ index: 30, height: 24 }, viewport)).toBe(31 * 24 - 240);
  });

  test('露出一半也算看不全', () => {
    const halfShown = { ...viewport, scrollTop: 250 };
    expect(scrollTopToRevealRow({ index: 20, height: 24 }, halfShown)).toBe(21 * 24 - 240);
    expect(scrollTopToRevealRow({ index: 10, height: 24 }, halfShown)).toBe(240);
  });
});
