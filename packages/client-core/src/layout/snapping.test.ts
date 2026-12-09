import { describe, expect, test } from 'vitest';
import { MOVE_SNAP_EDGES, snapRect } from './snapping.ts';

const OTHER = { x: 100, y: 100, w: 200, h: 100 };
const MOVE = { threshold: 8, edges: MOVE_SNAP_EDGES };

describe('对齐参考线：挪卡（需求 0192）', () => {
  test('左边离别的卡的左边 5 像素：吸上，画一条贯穿两张卡的竖线', () => {
    const result = snapRect({ x: 105, y: 400, w: 150, h: 80 }, [OTHER], MOVE);
    expect(result.offset).toEqual({ x: -5, y: 0 });
    expect(result.guides).toEqual([
      { kind: 'align', from: { x: 100, y: 100 }, to: { x: 100, y: 480 } },
    ]);
  });

  test('超过阈值不吸、不画线', () => {
    const result = snapRect({ x: 109, y: 400, w: 150, h: 80 }, [OTHER], MOVE);
    expect(result).toEqual({ offset: { x: 0, y: 0 }, guides: [] });
  });

  test('右边对右边、左边贴别的卡的右边、中线对中线都吸', () => {
    expect(snapRect({ x: 147, y: 400, w: 150, h: 80 }, [OTHER], MOVE).offset.x).toBe(3);
    expect(snapRect({ x: 302, y: 400, w: 150, h: 80 }, [OTHER], MOVE).offset.x).toBe(-2);
    // 中线 200：矩形宽 60，左边 168 时中线 198
    expect(snapRect({ x: 168, y: 400, w: 60, h: 80 }, [OTHER], MOVE).offset.x).toBe(2);
  });

  test('右边贴别的卡的左边：差 3 像素就吸上（终边贴对方起边）', () => {
    const result = snapRect({ x: -53, y: 400, w: 150, h: 80 }, [OTHER], MOVE);
    expect(result.offset).toEqual({ x: 3, y: 0 });
    expect(result.guides).toEqual([
      { kind: 'align', from: { x: 100, y: 100 }, to: { x: 100, y: 480 } },
    ]);
  });

  test('挨着的邻居在右边：右边离它左边 15 像素，吸成 12 像素缝，画缝里那一小段', () => {
    const result = snapRect({ x: -59, y: 110, w: 150, h: 60 }, [OTHER], MOVE);
    expect(result.offset.x).toBe(-3);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 88, y: 140 },
      to: { x: 100, y: 140 },
    });
  });

  test('挨着的邻居在下面：下边离它上边 14 像素，吸成 12 像素缝，画竖着的一小段', () => {
    const result = snapRect({ x: 150, y: 30, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.y).toBe(-2);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 200, y: 88 },
      to: { x: 200, y: 100 },
    });
  });

  test('挨着的邻居：左边离别的卡右边 12 像素缝差 3 像素就吸成 12，画缝里那一小段', () => {
    const result = snapRect({ x: 315, y: 110, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.x).toBe(-3);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 300, y: 140 },
      to: { x: 312, y: 140 },
    });
  });

  test('留缝时两张卡上下没重叠（隔着但在 160 以内）：那一小段画在拖着的那张卡的中线上，不落在两张卡之间的空处', () => {
    const result = snapRect({ x: 315, y: 230, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.x).toBe(-3);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 300, y: 260 },
      to: { x: 312, y: 260 },
    });
  });

  test('竖着留缝、左右没重叠：那一小段画在拖着的那张卡的竖中线上', () => {
    const result = snapRect({ x: 330, y: 214, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.y).toBe(-2);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 380, y: 200 },
      to: { x: 380, y: 212 },
    });
  });

  test('隔得远的卡不比留缝：另一条轴上离开超过 160 像素就不吸 12 像素缝', () => {
    const result = snapRect({ x: 315, y: 500, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.x).toBe(0);
  });

  test('几条都在阈值里：取挪得最少的那一条；横竖两个方向各吸一条', () => {
    const others = [OTHER, { x: 104, y: 300, w: 50, h: 50 }];
    const result = snapRect({ x: 103, y: 102, w: 150, h: 80 }, others, MOVE);
    expect(result.offset).toEqual({ x: 1, y: -2 });
    expect(result.guides).toHaveLength(2);
  });

  test('竖着那条轴：上边对上边，画一条贯穿两张卡的横线', () => {
    const result = snapRect({ x: 500, y: 96, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.y).toBe(4);
    expect(result.guides).toEqual([
      { kind: 'align', from: { x: 100, y: 100 }, to: { x: 600, y: 100 } },
    ]);
  });

  test('竖着留缝：上边离别的卡下边 12 像素缝，画两张卡之间竖着的一小段', () => {
    const result = snapRect({ x: 150, y: 210, w: 100, h: 60 }, [OTHER], MOVE);
    expect(result.offset.y).toBe(2);
    expect(result.guides).toContainEqual({
      kind: 'gap',
      from: { x: 200, y: 200 },
      to: { x: 200, y: 212 },
    });
  });
});

describe('对齐参考线：改大小（需求 0192）', () => {
  test('只吸被拖的那条边：拖右边时左边离得再近也不吸', () => {
    const right = new Set(['right'] as const);
    const leftNear = snapRect({ x: 103, y: 400, w: 400, h: 80 }, [OTHER], {
      threshold: 8,
      edges: right,
    });
    expect(leftNear.offset.x).toBe(0);
    const rightNear = snapRect({ x: 0, y: 400, w: 296, h: 80 }, [OTHER], {
      threshold: 8,
      edges: right,
    });
    expect(rightNear.offset.x).toBe(4);
  });

  test('缩小了阈值跟着变：缩到 50% 时屏幕 8 像素是世界 16 像素', () => {
    const result = snapRect({ x: 112, y: 400, w: 150, h: 80 }, [OTHER], {
      threshold: 16,
      edges: MOVE_SNAP_EDGES,
    });
    expect(result.offset.x).toBe(-12);
  });
});
