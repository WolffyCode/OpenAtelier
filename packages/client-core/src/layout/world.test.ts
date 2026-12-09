import { describe, expect, test } from 'vitest';
import { screenPointOf, worldPointAt } from './world.ts';

describe('世界坐标和画布区坐标（需求 0186、0192）', () => {
  test('世界里一点在画布区里的位置：减去镜头左上角，再乘缩放', () => {
    expect(screenPointOf({ x: 100, y: -50, zoom: 0.5 }, { x: 300, y: 150 })).toEqual({
      x: 100,
      y: 100,
    });
  });

  test('跟「画布区里一点是世界里哪一点」互为反过来', () => {
    const camera = { x: -320, y: 75, zoom: 1.25 };
    const world = { x: 412, y: -96 };
    const back = worldPointAt(camera, screenPointOf(camera, world));
    expect(back.x).toBeCloseTo(world.x, 9);
    expect(back.y).toBeCloseTo(world.y, 9);
  });
});
