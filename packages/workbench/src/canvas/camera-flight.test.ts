import { describe, expect, test } from 'vitest';
import { createCameraStore } from './camera-store.ts';
import { flyCamera } from './camera-flight.ts';

const AREA = { width: 1200, height: 900 };

describe('镜头飞过去（需求 0190）', () => {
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
