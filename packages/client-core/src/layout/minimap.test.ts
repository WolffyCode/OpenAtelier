import { describe, expect, test } from 'vitest';
import { minimapProjectionOf, minimapRectOf, worldAtMinimap } from './minimap.ts';

const SIZE = { width: 212, height: 132 };

describe('小地图的换算（需求 0191）', () => {
  test('所有卡和眼前这一块整个放进去、居中，四边至少留出它自己大小的 8%', () => {
    const rects = [
      { x: 0, y: 0, w: 1000, h: 600 },
      { x: 2000, y: 100, w: 400, h: 300 },
    ];
    const projection = minimapProjectionOf(rects, SIZE);
    const all = minimapRectOf(projection, { x: 0, y: 0, w: 2400, h: 600 });
    expect(all.x).toBeGreaterThanOrEqual(all.w * 0.08 - 1e-9);
    expect(SIZE.width - (all.x + all.w)).toBeGreaterThanOrEqual(all.w * 0.08 - 1e-9);
    expect(all.y).toBeGreaterThanOrEqual(0);
    expect(all.x + all.w / 2).toBeCloseTo(SIZE.width / 2, 6);
    expect(all.y + all.h / 2).toBeCloseTo(SIZE.height / 2, 6);
  });

  test('小地图上的点换回世界坐标是同一点', () => {
    const projection = minimapProjectionOf([{ x: -500, y: 300, w: 1200, h: 900 }], SIZE);
    const mapped = minimapRectOf(projection, { x: 100, y: 400, w: 0, h: 0 });
    const back = worldAtMinimap(projection, { x: mapped.x, y: mapped.y });
    expect(back.x).toBeCloseTo(100, 6);
    expect(back.y).toBeCloseTo(400, 6);
  });
});
