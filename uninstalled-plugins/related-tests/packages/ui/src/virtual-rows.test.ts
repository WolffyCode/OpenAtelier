import { describe, expect, test } from 'vitest';
import { anchorAt, layoutRows, visibleRows } from './virtual-rows.ts';

const ESTIMATE = 40;
const KEYS = Array.from({ length: 5000 }, (_, index) => `row-${index}`);

describe('行高不一样的长列表只画看得见的那几行', () => {
  test('量过的行按量到的高度排，没量过的按估计的', () => {
    const heights = new Map([
      ['a', 100],
      ['c', 10],
    ]);
    expect(layoutRows(['a', 'b', 'c'], heights, ESTIMATE)).toEqual({
      offsets: [0, 100, 140],
      totalHeight: 150,
    });
  });

  test('5000 行里只取看得见的那一段，上下多画一点；滚到底取到最后一行', () => {
    const layout = layoutRows(KEYS, new Map(), ESTIMATE);
    expect(layout.totalHeight).toBe(200_000);
    expect(visibleRows(layout, { scrollTop: 4000, height: 400 }, 80)).toEqual({
      first: 98,
      end: 113,
    });
    expect(visibleRows(layout, { scrollTop: 0, height: 400 }, 80)).toEqual({ first: 0, end: 13 });
    const bottom = visibleRows(layout, { scrollTop: 199_600, height: 400 }, 80);
    expect(bottom.end).toBe(5000);
  });

  test('没有行时什么都不画', () => {
    expect(
      visibleRows(layoutRows([], new Map(), ESTIMATE), { scrollTop: 0, height: 400 }, 80),
    ).toEqual({
      first: 0,
      end: 0,
    });
  });

  test('视口顶边落在哪一行、落在这一行里多深；没有行时为 null', () => {
    const layout = layoutRows(['a', 'b', 'c'], new Map([['a', 100]]), ESTIMATE);
    expect(anchorAt(layout, ['a', 'b', 'c'], 120)).toEqual({ key: 'b', depth: 20 });
    expect(anchorAt(layout, ['a', 'b', 'c'], 0)).toEqual({ key: 'a', depth: 0 });
    expect(anchorAt(layoutRows([], new Map(), ESTIMATE), [], 0)).toBeNull();
  });
});
