import { describe, expect, test } from 'vitest';
import { floatCardState, gridCardState } from '../testing.tsx';
import { boxOfCard, cardLayers } from './card-layers.ts';

// 一列 30 像素、一行 40 像素，画布区 968 × 648：跟工作台测试里的窗口一样
const VIEWPORT = { metrics: { colPx: 30, rowPx: 40 }, areaSize: { width: 968, height: 648 } };

describe('把卡分到三层', () => {
  test('按状态分成普通、固定、悬浮三层，各层里保持原来的顺序', () => {
    const first = gridCardState({ col: 0, row: 0, w: 4, h: 4 });
    const pinned = gridCardState({ col: 4, row: 0, w: 4, h: 4 }, 'pinned');
    const floating = floatCardState({ left: 0.1, top: 0.1, width: 0.2, height: 0.2 });
    const second = gridCardState({ col: 8, row: 0, w: 4, h: 4 });
    const layers = cardLayers([first, pinned, floating, second]);
    expect(layers.normal.map((card) => card.id)).toEqual([first.id, second.id]);
    expect(layers.pinned.map((card) => card.id)).toEqual([pinned.id]);
    expect(layers.floating.map((card) => card.id)).toEqual([floating.id]);
  });

  test('画布上没有卡时三层都是空的', () => {
    expect(cardLayers([])).toEqual({ normal: [], pinned: [], floating: [] });
  });
});

describe('一张卡此刻在画布区里占的比例', () => {
  test('普通卡要减掉滚动位置：滚到第 10 列时，第 10 列的卡贴着画布区左边', () => {
    const card = gridCardState({ col: 10, row: 0, w: 8, h: 8 });
    const box = boxOfCard(card, { ...VIEWPORT, viewCol: 10 });
    expect(box.left).toBeCloseTo(8 / 968, 5);
    expect(box.width).toBeCloseTo((8 * 30 - 8) / 968, 5);
  });

  test('滚动位置左边的普通卡夹回画布区里，比例不会是负数', () => {
    const card = gridCardState({ col: 0, row: 0, w: 8, h: 8 });
    expect(boxOfCard(card, { ...VIEWPORT, viewCol: 20 }).left).toBe(0);
  });

  test('固定卡的 rect 本来就是屏幕坐标，不减滚动位置', () => {
    const card = gridCardState({ col: 4, row: 2, w: 6, h: 4 }, 'pinned');
    const box = boxOfCard(card, { ...VIEWPORT, viewCol: 20 });
    expect(box.left).toBeCloseTo((8 + 4 * 30) / 968, 5);
    expect(box.top).toBeCloseTo((8 + 2 * 40) / 648, 5);
  });

  test('悬浮卡本来就是比例，原样返回', () => {
    const box = { left: 0.3, top: 0.4, width: 0.2, height: 0.25 };
    expect(boxOfCard(floatCardState(box), { ...VIEWPORT, viewCol: 7 })).toEqual(box);
  });
});
