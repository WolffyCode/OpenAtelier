import { describe, expect, test } from 'vitest';
import { createCameraStore } from './camera-store.ts';
import { cameraBetween, easeInOutCubic, flightDurationOf, flyCamera } from './camera-flight.ts';

const AREA = { width: 1200, height: 900 };

describe('镜头飞过去（需求 0190）', () => {
  test('easeInOutCubic：起点 0、中点 0.5、终点 1，两头慢', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
  });

  test('飞多久：320 毫秒起，越远越长，最长 560 毫秒', () => {
    const home = { x: 0, y: 0, zoom: 1 };
    expect(flightDurationOf(home, home, AREA)).toBe(320);
    const oneScreen = { x: 1200, y: 900, zoom: 1 };
    expect(flightDurationOf(home, oneScreen, AREA)).toBeCloseTo(440, 0);
    expect(flightDurationOf(home, { x: 50_000, y: 0, zoom: 1 }, AREA)).toBe(560);
  });

  test('两个镜头之间按进度插位置和缩放', () => {
    const from = { x: 0, y: 100, zoom: 0.5 };
    const to = { x: 200, y: 300, zoom: 1 };
    expect(cameraBetween(from, to, 0.5)).toEqual({ x: 100, y: 200, zoom: 0.75 });
  });

  test('飞到终点停下；半路按下指针就停在半路；新的一趟停掉上一趟', async () => {
    const area = document.createElement('div');
    document.body.append(area);
    const camera = createCameraStore({ x: 0, y: 0, zoom: 1 });
    const target = { x: 400, y: 200, zoom: 1 };
    flyCamera(camera, target, { area, size: AREA });
    await expect.poll(() => camera.get()).toEqual(target);

    flyCamera(camera, { x: 40_000, y: 0, zoom: 1 }, { area, size: AREA });
    await expect.poll(() => camera.get().x).toBeGreaterThan(target.x);
    area.dispatchEvent(new PointerEvent('pointerdown'));
    const stoppedAt = camera.get();
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    expect(camera.get()).toEqual(stoppedAt);
    expect(stoppedAt.x).toBeLessThan(40_000);

    const stop = flyCamera(camera, { x: 0, y: 0, zoom: 1 }, { area, size: AREA });
    stop();
    const afterStop = camera.get();
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(camera.get()).toEqual(afterStop);
    area.remove();
  });
});
