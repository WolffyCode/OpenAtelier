import { describe, expect, test } from 'vitest';
import {
  edgesOfPixels,
  pixelsOfEdges,
  resizedEdges,
  roomAround,
  type EdgeBox,
} from './resize-geometry.ts';

// 一块 200 × 100 的卡，四周留着很大的空间；最小 40 × 30
const ORIGIN: EdgeBox = { left: 100, top: 50, right: 300, bottom: 150 };
const LIMITS = {
  bounds: { left: 0, top: 0, right: 1000, bottom: 600 },
  minimum: { width: 40, height: 30 },
};

function resized(edge: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw', x: number, y: number) {
  return resizedEdges({ origin: ORIGIN, edge, pointer: { x, y }, limits: LIMITS });
}

describe('拖四条边：只动被拖的那一条', () => {
  test('拖右边：右边跟着指针走，另外三条边不动', () => {
    expect(resized('e', 420, 999)).toEqual({ ...ORIGIN, right: 420 });
  });

  test('拖上边：上边跟着指针走，下边不动', () => {
    expect(resized('n', 999, 20)).toEqual({ ...ORIGIN, top: 20 });
  });

  test('边跟着指针走的是像素，不吸附格子', () => {
    expect(resized('s', 0, 157).bottom).toBe(157);
  });

  test('缩到最小尺寸就停', () => {
    expect(resized('e', 0, 0).right).toBe(ORIGIN.left + LIMITS.minimum.width);
    expect(resized('n', 0, 9999).top).toBe(ORIGIN.bottom - LIMITS.minimum.height);
  });

  test('伸到边界就停', () => {
    expect(resized('e', 9999, 0).right).toBe(LIMITS.bounds.right);
    expect(resized('w', -9999, 0).left).toBe(LIMITS.bounds.left);
    expect(resized('s', 0, 9999).bottom).toBe(LIMITS.bounds.bottom);
  });
});

describe('拖四个角：按原来的长宽比整体放大缩小', () => {
  test('往外拖右下角：长宽比不变，不动的是左上角', () => {
    const box = resized('se', 500, 300);
    expect(box.left).toBe(ORIGIN.left);
    expect(box.top).toBe(ORIGIN.top);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
    expect(box.right - box.left).toBeGreaterThan(200);
  });

  test('往里拖右下角：整体缩小，长宽比还是 2:1', () => {
    const box = resized('se', 220, 120);
    expect(box.right - box.left).toBeGreaterThan(LIMITS.minimum.width);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
  });

  test('拖左上角：不动的是右下角，长宽比不变', () => {
    const box = resized('nw', 40, 20);
    expect(box.right).toBe(ORIGIN.right);
    expect(box.bottom).toBe(ORIGIN.bottom);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
  });

  test('只沿一个方向拖也等比：指针投到对角线上，另一边跟着长', () => {
    const box = resized('se', 500, 150);
    expect(box.bottom - box.top).toBeGreaterThan(100);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
  });

  test('碰到边界就停，而且还是等比：这里高度先到底', () => {
    const box = resizedEdges({
      origin: ORIGIN,
      edge: 'se',
      pointer: { x: 9999, y: 9999 },
      limits: { ...LIMITS, bounds: { left: 0, top: 0, right: 1000, bottom: 250 } },
    });
    expect(box.bottom).toBe(250);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
  });

  test('往回拖过了不动的那个角：缩到最小，而且两边都不小于最小尺寸', () => {
    const box = resized('se', -500, -500);
    expect(box.right - box.left).toBeGreaterThanOrEqual(LIMITS.minimum.width);
    expect(box.bottom - box.top).toBe(LIMITS.minimum.height);
    expect((box.right - box.left) / (box.bottom - box.top)).toBeCloseTo(2, 5);
  });
});

describe('像素矩形和四条边', () => {
  test('换过去再换回来还是原来那一块', () => {
    const pixels = { left: 10, top: 20, width: 300, height: 120 };
    expect(pixelsOfEdges(edgesOfPixels(pixels))).toEqual(pixels);
  });
});

describe('一张卡四个方向能伸到哪', () => {
  const rect = { col: 10, row: 4, w: 6, h: 4 };

  test('没有邻居时：左到第 0 列、上到第 0 行、下到画布底、右到给的上限', () => {
    expect(roomAround({ rect, others: [], rightLimit: 40 })).toEqual({
      col: 0,
      row: 0,
      w: 40,
      h: 16,
    });
  });

  test('同几行里的邻居挡住左右，同几列里的邻居挡住上下', () => {
    const left = { col: 4, row: 4, w: 2, h: 4 };
    const right = { col: 20, row: 6, w: 4, h: 4 };
    const below = { col: 12, row: 12, w: 2, h: 2 };
    expect(roomAround({ rect, others: [left, right, below], rightLimit: 40 })).toEqual({
      col: 6,
      row: 0,
      w: 14,
      h: 12,
    });
  });

  test('错开行的邻居不挡：只有跟自己同几行的才算', () => {
    const apart = { col: 18, row: 12, w: 4, h: 4 };
    expect(roomAround({ rect, others: [apart], rightLimit: 40 }).w).toBe(40);
  });
});
