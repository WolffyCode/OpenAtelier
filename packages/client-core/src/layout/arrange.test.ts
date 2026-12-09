import { describe, expect, test } from 'vitest';
import type { CardState } from '../models/canvas-state.ts';
import { gridRects, rowRects, stackedCardIds, unstackedRects } from './arrange.ts';
import { blankCardAt } from './testing.ts';
import { rectsOverlap, type WorldRect } from './world.ts';

function finalRects(cards: readonly CardState[], moved: ReadonlyMap<string, WorldRect>) {
  return cards.map((card) => moved.get(card.id) ?? card.rect);
}

function hasAnyOverlap(rects: readonly WorldRect[]): boolean {
  return rects.some((rect, index) =>
    rects.slice(index + 1).some((other) => rectsOverlap(rect, other)),
  );
}

describe('叠着的卡（需求 0194）', () => {
  test('跟别的卡有重叠的才算；只碰到边、隔开的不算', () => {
    const bottom = blankCardAt('bottom', { x: 0, y: 0, w: 200, h: 200 });
    const top = blankCardAt('top', { x: 150, y: 150, w: 200, h: 200 });
    const touching = blankCardAt('touching', { x: 1000, y: 0, w: 100, h: 100 });
    const neighbour = blankCardAt('neighbour', { x: 1100, y: 0, w: 100, h: 100 });
    expect(stackedCardIds([bottom, top, touching, neighbour])).toEqual([bottom.id, top.id]);
  });
});

describe('解开叠住的（需求 0194）', () => {
  test('下面那张不动，上面叠住的往最近的方向挪开、留一个缝；大小不变；没叠住的不动', () => {
    const bottom = blankCardAt('bottom', { x: 0, y: 0, w: 300, h: 200 }, 1);
    // 往右露出一大截：往右挪最近
    const top = blankCardAt('top', { x: 250, y: 40, w: 300, h: 200 }, 2);
    const alone = blankCardAt('alone', { x: 2000, y: 0, w: 100, h: 100 }, 3);
    const moved = unstackedRects([top, alone, bottom]);
    expect([...moved.keys()]).toEqual([top.id]);
    expect(moved.get(top.id)).toEqual({ x: 312, y: 40, w: 300, h: 200 });
  });

  test('四个方向挑挪得最少的：往上露出来的就往上挪', () => {
    const bottom = blankCardAt('bottom', { x: 0, y: 300, w: 400, h: 300 }, 1);
    const top = blankCardAt('top', { x: 50, y: 250, w: 200, h: 100 }, 2);
    expect(unstackedRects([bottom, top]).get(top.id)).toEqual({ x: 50, y: 188, w: 200, h: 100 });
  });

  test('一摞好几张叠在同一处：一张张挪开以后谁跟谁都不叠', () => {
    const cards = [0, 1, 2, 3, 4].map((index) =>
      blankCardAt(`stack${String(index)}`, { x: index * 10, y: index * 10, w: 300, h: 200 }, index),
    );
    const moved = unstackedRects(cards);
    expect(moved.size).toBe(4);
    expect(hasAnyOverlap(finalRects(cards, moved))).toBe(false);
  });

  test('没叠住的卡一律不动：叠住的那张挪开时就算正好挪到它身上也不行，要绕过它；挪完谁跟谁都不叠', () => {
    const bottom = blankCardAt('bottom', { x: 0, y: 0, w: 400, h: 800 }, 1);
    const top = blankCardAt('top', { x: 300, y: 100, w: 400, h: 300 }, 2);
    // 离 top 原来的右边正好 12、不跟任何卡叠：top 往右挪最近，挪到 412 就会盖住它
    const bystander = blankCardAt('bystander', { x: 712, y: 0, w: 300, h: 300 }, 3);
    const cards = [bottom, top, bystander];
    const moved = unstackedRects(cards);
    expect([...moved.keys()]).toEqual([top.id]);
    expect(hasAnyOverlap(finalRects(cards, moved))).toBe(false);
  });
});

describe('排成一行（需求 0194）', () => {
  test('按位置从左到右排，顶边对齐第一张，间距 12，大小不变', () => {
    const second = blankCardAt('second', { x: 500, y: 300, w: 200, h: 100 });
    const first = blankCardAt('first', { x: 100, y: 80, w: 300, h: 250 });
    const third = blankCardAt('third', { x: 900, y: 0, w: 150, h: 400 });
    const rects = rowRects([third, second, first]);
    expect(rects.get(first.id)).toEqual({ x: 100, y: 80, w: 300, h: 250 });
    expect(rects.get(second.id)).toEqual({ x: 412, y: 80, w: 200, h: 100 });
    expect(rects.get(third.id)).toEqual({ x: 624, y: 80, w: 150, h: 400 });
  });

  test('没有卡就什么都不挪', () => {
    expect(rowRects([]).size).toBe(0);
  });
});

describe('排成网格（需求 0194）', () => {
  test('按阅读顺序排（顶边差几像素的算同一行），一行超过 1.6 屏宽就换行；行高取这一行最高的，从最左上起', () => {
    // 摆成两行两列、上下错开几像素；一屏 1000 宽，一行最宽 1600：放得下三张 500 宽的（1524），第四张换行
    const topLeft = blankCardAt('top-left', { x: 0, y: 5, w: 500, h: 500 });
    const topRight = blankCardAt('top-right', { x: 600, y: 0, w: 500, h: 400 });
    const bottomLeft = blankCardAt('bottom-left', { x: 0, y: 700, w: 500, h: 300 });
    const bottomRight = blankCardAt('bottom-right', { x: 600, y: 690, w: 500, h: 200 });
    const rects = gridRects([bottomRight, topRight, bottomLeft, topLeft], 1000);
    expect(rects.get(topLeft.id)).toEqual({ x: 0, y: 0, w: 500, h: 500 });
    expect(rects.get(topRight.id)).toEqual({ x: 512, y: 0, w: 500, h: 400 });
    expect(rects.get(bottomLeft.id)).toEqual({ x: 1024, y: 0, w: 500, h: 300 });
    // 第一行最高的是第一张 500
    expect(rects.get(bottomRight.id)).toEqual({ x: 0, y: 512, w: 500, h: 200 });
  });

  test('一张比 1.6 屏还宽的卡自己占一行，不会排出空行', () => {
    const wide = blankCardAt('wide', { x: 0, y: 0, w: 3000, h: 100 });
    const next = blankCardAt('next', { x: 0, y: 500, w: 100, h: 100 });
    const rects = gridRects([wide, next], 1000);
    expect(rects.get(wide.id)).toEqual({ x: 0, y: 0, w: 3000, h: 100 });
    expect(rects.get(next.id)).toEqual({ x: 0, y: 112, w: 100, h: 100 });
  });
});
