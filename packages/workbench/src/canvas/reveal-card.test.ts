import { describe, expect, test } from 'vitest';
import { cameraRevealing, visibleShareOf } from './reveal-card.ts';

const AREA = { width: 1000, height: 600 };
const HOME = { x: 0, y: 0, zoom: 1 };

describe('镜头跟过去要到哪（需求 0190）', () => {
  test('卡已经整个看得见：镜头不动', () => {
    expect(cameraRevealing(HOME, { x: 100, y: 100, w: 300, h: 200 }, AREA)).toBe(HOME);
  });

  test('卡在右边露出一半：只往右挪最少的距离，卡右边留 28 像素', () => {
    const rect = { x: 900, y: 100, w: 300, h: 200 };
    expect(cameraRevealing(HOME, rect, AREA)).toEqual({ x: 1200 + 28 - 1000, y: 0, zoom: 1 });
  });

  test('缩得看不清（小于 60%）：回到 100%，卡摆在画布区正中', () => {
    const rect = { x: 2000, y: 1000, w: 400, h: 200 };
    expect(cameraRevealing({ x: 0, y: 0, zoom: 0.4 }, rect, AREA)).toEqual({
      x: 2000 + 200 - 500,
      y: 1000 + 100 - 300,
      zoom: 1,
    });
  });

  test('卡比画布区还大：回到 100% 时对齐左上，留出边', () => {
    const rect = { x: 2000, y: 1000, w: 1400, h: 900 };
    expect(cameraRevealing({ x: 0, y: 0, zoom: 0.3 }, rect, AREA)).toEqual({
      x: 2000 - 28,
      y: 1000 - 28,
      zoom: 1,
    });
  });

  test('卡露在视口里的部分占它多大', () => {
    expect(visibleShareOf(HOME, { x: 100, y: 100, w: 200, h: 100 }, AREA)).toBe(1);
    expect(visibleShareOf(HOME, { x: 900, y: 100, w: 200, h: 100 }, AREA)).toBe(0.5);
    expect(visibleShareOf(HOME, { x: 2000, y: 100, w: 200, h: 100 }, AREA)).toBe(0);
  });
});
