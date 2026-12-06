import { expect, test } from 'vitest';
import { chartLayoutOf, nearestRow, spreadLabels } from './chart-layout.ts';

const FRAME = { width: 340, height: 120, left: 40, right: 0, top: 10, bottom: 10 };
const GROUP = {
  unit: 'ms',
  series: [
    { name: '前', values: [0, 100, 50] },
    { name: '后', values: [-100, 0, 0] },
  ],
};

test('刻度从上到下，0 以下的也在图里；折线的点落在每一行的中心', () => {
  const layout = chartLayoutOf(GROUP, 3, FRAME);
  expect(layout.ticks.map((tick) => tick.value)).toEqual([-100, -50, 0, 50, 100]);
  expect(layout.ticks.map((tick) => tick.y)).toEqual([110, 85, 60, 35, 10]);
  expect(layout.columns).toEqual([90, 190, 290]);
  expect(layout.lines[0]).toEqual({ path: 'M90 60L190 10L290 35', ys: [60, 10, 35] });
});

test('柱子都从 0 那条线长出来，一行里并排、居中、不重叠', () => {
  const { bars } = chartLayoutOf(GROUP, 3, FRAME);
  expect(bars).toHaveLength(6);
  expect(bars.every((bar) => /^M[\d.]+ 60V/u.test(bar.path))).toBe(true);
  const [first, second] = bars.filter((bar) => bar.rowIndex === 0);
  expect(first?.path.startsWith('M71 60')).toBe(true);
  expect(second?.path.startsWith('M91 60')).toBe(true);
});

test('挤了就隔几行写一个名字', () => {
  const many = { unit: '', series: [{ name: 'a', values: Array.from({ length: 30 }, () => 1) }] };
  expect(chartLayoutOf(many, 30, FRAME).labelledRows).toEqual([0, 6, 12, 18, 24]);
  expect(chartLayoutOf(GROUP, 3, FRAME).labelledRows).toEqual([0, 1, 2]);
});

test('最近的一行；线尾的名字错开、不出下边界', () => {
  expect(nearestRow([10, 50, 90], 68)).toBe(1);
  expect(nearestRow([10, 50, 90], 500)).toBe(2);
  expect(spreadLabels([20, 22, 80], 14, 100)).toEqual([20, 34, 80]);
  expect(spreadLabels([98, 99], 14, 100)).toEqual([86, 100]);
});
