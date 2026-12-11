import { expect, test } from 'vitest';
import {
  axisTicks,
  chartGroupsOf,
  isNumericColumn,
  nextSort,
  sortedRowIndexes,
  type TableText,
} from './table-data.ts';

const SCROLL: TableText = {
  head: ['屏数', '改之前', '改之后', '掉帧'],
  rows: [
    ['1 屏', '14 ms', '11 ms', '0%'],
    ['10 屏', '1,041 ms', '14 ms', '12.5%'],
    ['5 屏', '22 ms', '13 ms', '3%'],
  ],
};

function columnOf(...cells: string[]): TableText {
  return { head: ['值'], rows: cells.map((cell) => [cell]) };
}

test('数字列：带单位、千分位、百分比、负数、货币都算；空格子不影响；有一格不是数就不算', () => {
  expect(isNumericColumn(columnOf('1,234', '-5', '—'), 0)).toBe(true);
  expect(isNumericColumn(columnOf('$3.50', '$4'), 0)).toBe(true);
  expect(isNumericColumn(columnOf('38 秒', '4 秒'), 0)).toBe(true);
  expect(isNumericColumn(columnOf('1', '很多'), 0)).toBe(false);
  expect(isNumericColumn(columnOf('', '-'), 0)).toBe(false);
  expect(isNumericColumn(columnOf('2026-12-06'), 0)).toBe(false);
});

test('点表头：从小到大、从大到小、回到原样；换一列从头来', () => {
  const ascending = nextSort(null, 1);
  expect(ascending).toEqual({ column: 1, direction: 'ascending' });
  const descending = nextSort(ascending, 1);
  expect(descending).toEqual({ column: 1, direction: 'descending' });
  expect(nextSort(descending, 1)).toBeNull();
  expect(nextSort(descending, 2)).toEqual({ column: 2, direction: 'ascending' });
});

test('数字按数值排，名字里的数字也按大小；空的两个方向都在最后', () => {
  expect(sortedRowIndexes(SCROLL, { column: 1, direction: 'descending' })).toEqual([1, 2, 0]);
  expect(sortedRowIndexes(SCROLL, { column: 0, direction: 'ascending' })).toEqual([0, 2, 1]);
  expect(sortedRowIndexes(SCROLL, null)).toEqual([0, 1, 2]);
  const gaps: TableText = { head: ['值'], rows: [['-'], ['2'], ['1']] };
  expect(sortedRowIndexes(gaps, { column: 0, direction: 'ascending' })).toEqual([2, 1, 0]);
  expect(sortedRowIndexes(gaps, { column: 0, direction: 'descending' })).toEqual([1, 2, 0]);
});

test('能画的列按单位分组；行太少、太多列、缺数的不画', () => {
  expect(chartGroupsOf(SCROLL)).toEqual([
    {
      unit: 'ms',
      series: [
        { name: '改之前', values: [14, 1041, 22] },
        { name: '改之后', values: [11, 14, 13] },
      ],
    },
    { unit: '%', series: [{ name: '掉帧', values: [0, 12.5, 3] }] },
  ]);
  expect(chartGroupsOf({ head: SCROLL.head, rows: SCROLL.rows.slice(0, 1) })).toEqual([]);
  const withGap: TableText = {
    head: ['名字', '值'],
    rows: [
      ['a', '1'],
      ['b', '-'],
    ],
  };
  expect(chartGroupsOf(withGap)).toEqual([]);
  const wide = ['a', '1', '1', '1', '1', '1', '1', '1'];
  expect(chartGroupsOf({ head: wide, rows: [wide, wide] })).toEqual([]);
});

test('刻度是整齐的数，包住所有的值，总含 0', () => {
  expect(axisTicks([14, 83])).toEqual([0, 25, 50, 75, 100]);
  expect(axisTicks([0.1, 0.35])).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
  expect(axisTicks([-30, 10])).toEqual([-30, -20, -10, 0, 10]);
  expect(axisTicks([0, 0])).toEqual([0]);
});
