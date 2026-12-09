import { describe, expect, test } from 'vitest';
import {
  boundsOf,
  cameraPlannedInView,
  isPointInRect,
  screenPointOf,
  screenViewOf,
  viewAreaOf,
  worldPointAt,
  type Camera,
} from './world.ts';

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

describe('点在不在矩形里、几块矩形的外框（需求 0191）', () => {
  const rect = { x: 10, y: 20, w: 100, h: 50 };

  test('左边、上边算里面，右边、下边算外面', () => {
    expect(isPointInRect({ x: 10, y: 20 }, rect)).toBe(true);
    expect(isPointInRect({ x: 109.9, y: 69.9 }, rect)).toBe(true);
    expect(isPointInRect({ x: 110, y: 30 }, rect)).toBe(false);
    expect(isPointInRect({ x: 30, y: 70 }, rect)).toBe(false);
    expect(isPointInRect({ x: 9.9, y: 30 }, rect)).toBe(false);
  });

  test('外框框住所有矩形：最左、最上、最右、最下；没有矩形就没有外框', () => {
    expect(
      boundsOf([{ x: 300, y: -40, w: 100, h: 60 }, rect, { x: -5, y: 500, w: 20, h: 30 }]),
    ).toEqual({ x: -5, y: -40, w: 405, h: 570 });
    expect(boundsOf([rect])).toEqual(rect);
    expect(boundsOf([])).toBeUndefined();
  });
});

describe('画布的「一屏」：顶上让开红绿灯那一条（需求 0197）', () => {
  const area = { width: 1000, height: 700 };
  const insetTop = 56;
  const camera: Camera = { x: 100, y: 200, zoom: 0.5 };

  test('一屏的大小去掉顶上那一条；没被占时就是整个画布区；占得比画布区还多是 0', () => {
    expect(viewAreaOf(area, insetTop)).toEqual({ width: 1000, height: 644 });
    expect(viewAreaOf(area, 0)).toEqual(area);
    expect(viewAreaOf({ width: 10, height: 20 }, insetTop)).toEqual({ width: 10, height: 0 });
  });

  test('一屏左上角那里的镜头：往下挪顶上那一条在世界里的长度（按缩放换算）', () => {
    expect(screenViewOf(camera, area, insetTop)).toEqual({
      camera: { x: 100, y: 312, zoom: 0.5 },
      area: { width: 1000, height: 644 },
    });
  });

  test('在一屏里定的镜头挪回画布区：一屏里的一点在画布区里往下挪了那一条', () => {
    const point = { x: 400, y: 500 };
    const planned = cameraPlannedInView({ camera, area, insetTop }, (view) => ({
      ...view.camera,
      x: point.x,
      y: point.y,
      zoom: 2,
    }));
    if (planned === undefined) {
      throw new Error('应该定出镜头');
    }
    // 定的是「一屏」左上角对着 point：画布区里 point 落在顶上那一条下面
    expect(screenPointOf(planned, point)).toEqual({ x: 0, y: insetTop });
  });

  test('不用动时交回原来的镜头，没得算时是 undefined', () => {
    expect(cameraPlannedInView({ camera, area, insetTop }, (view) => view.camera)).toBe(camera);
    expect(cameraPlannedInView({ camera, area, insetTop }, () => undefined)).toBeUndefined();
  });
});
