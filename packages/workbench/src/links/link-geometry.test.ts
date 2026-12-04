import { describe, expect, test } from 'vitest';
import { linkShape, type AreaBox } from './link-geometry.ts';

const SOURCE: AreaBox = { left: 0, top: 0, right: 200, bottom: 300 };
const FIRST = { outIndex: 0, inIndex: 0 };

describe('联动连线的形状', () => {
  test('目标卡在右边：从来源卡右边出发，平着扎进目标卡左边，箭头尖落在目标卡侧边', () => {
    const shape = linkShape(SOURCE, { left: 400, top: 0, right: 600, bottom: 300 }, FIRST);
    expect(shape.start).toEqual({ x: 200, y: 44 });
    expect(shape.head.startsWith('M400 44')).toBe(true);
    expect(shape.label.x).toBeGreaterThan(200);
    expect(shape.label.x).toBeLessThan(400);
  });

  test('目标卡在左边：从来源卡左边出发，扎进目标卡右边', () => {
    const shape = linkShape(SOURCE, { left: -400, top: 0, right: -100, bottom: 300 }, FIRST);
    expect(shape.start.x).toBe(0);
    expect(shape.head.startsWith('M-100 44')).toBe(true);
  });

  test('目标卡在正下方、正上方：竖着连，x 取两张卡横向重叠部分的中间', () => {
    const below = linkShape(SOURCE, { left: 50, top: 400, right: 250, bottom: 600 }, FIRST);
    expect(below.start).toEqual({ x: 125, y: 300 });
    expect(below.head.startsWith('M125 400')).toBe(true);
    const above = linkShape(SOURCE, { left: 50, top: -400, right: 250, bottom: -100 }, FIRST);
    expect(above.start).toEqual({ x: 125, y: 0 });
  });

  test('同一张卡出发、指向同一张卡的几条线错开；错开不会越过卡的下边', () => {
    const target: AreaBox = { left: 400, top: 0, right: 600, bottom: 60 };
    const second = linkShape(SOURCE, target, { outIndex: 1, inIndex: 1 });
    expect(second.start.y).toBe(62);
    expect(second.head.startsWith('M400 40')).toBe(true);
  });
});
