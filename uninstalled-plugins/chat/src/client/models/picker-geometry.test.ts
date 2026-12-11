import { describe, expect, test } from 'vitest';
import { columnLinkOf, columnLookOf, type ColumnBox } from './picker-geometry.ts';

const ROW = 30;

function columnWith(selected: number, patch: Partial<ColumnBox> = {}): ColumnBox {
  const rows = [0, 1, 2, 3].map((index) => ({
    top: index * ROW,
    height: ROW,
    isSelected: index === selected,
  }));
  return {
    left: 0,
    top: 10,
    width: 100,
    height: 90,
    scrollTop: 0,
    scrollHeight: 120,
    rows,
    ...patch,
  };
}

describe('两栏之间的线', () => {
  test('亮的那根连着选中的两行，别的看得见的行各一根淡线', () => {
    const link = columnLinkOf(columnWith(0), columnWith(1, { left: 140 }));
    expect(link.lit).toMatchObject({ from: { x: 98, y: 25 }, to: { x: 142, y: 55 } });
    // 第 4 行在列表外面，不连
    expect(link.fan).toHaveLength(2);
  });

  test('左边选中的滚出去了就都不画；右边选中的滚出去了只剩淡线', () => {
    const right = columnWith(0, { left: 140, scrollTop: 30 });
    expect(columnLinkOf(columnWith(3), right)).toEqual({ lit: null, fan: [] });
    const link = columnLinkOf(columnWith(0), right);
    expect(link.lit).toBeNull();
    expect(link.fan).toHaveLength(3);
  });
});

test('选中那一行的底跟着它走；只有还能滚的那一边渐隐', () => {
  expect(columnLookOf(columnWith(2))).toEqual({
    highlight: { top: 60, height: 30 },
    fadeTop: 0,
    fadeBottom: 20,
  });
  expect(columnLookOf(columnWith(-1, { scrollTop: 30 }))).toEqual({
    highlight: null,
    fadeTop: 20,
    fadeBottom: 0,
  });
});
