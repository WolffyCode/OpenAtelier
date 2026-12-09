import type { Camera } from '@openatelier/client-core';
import type { CameraStore } from './camera-store.ts';

// 镜头飞过去（设计第 3.1 节）：320 毫秒起、越远越长、最长 560 毫秒，缓动 easeInOutCubic；用户一碰滚轮、按下指针就停
const MIN_FLIGHT_MS = 320;
const MAX_FLIGHT_MS = 560;
// 每飞过一屏（画布区对角线那么长）多用这么久
const MS_PER_SCREEN = 120;
const HALF = 2;
const CUBIC = 3;
const FOUR = 4;

/** easeInOutCubic：起步、到站都慢，中间快。 */
export function easeInOutCubic(progress: number): number {
  if (progress < 1 / HALF) {
    return FOUR * progress ** CUBIC;
  }
  return 1 - (-HALF * progress + HALF) ** CUBIC / HALF;
}

/** 飞多久：按镜头挪过的屏幕距离（以画布区对角线为一屏）算，夹在 320～560 毫秒。 */
export function flightDurationOf(
  from: Camera,
  to: Camera,
  area: { readonly width: number; readonly height: number },
): number {
  const distance = Math.hypot((to.x - from.x) * from.zoom, (to.y - from.y) * from.zoom);
  const screens = distance / Math.max(1, Math.hypot(area.width, area.height));
  return Math.min(MAX_FLIGHT_MS, MIN_FLIGHT_MS + screens * MS_PER_SCREEN);
}

/** 两个镜头之间的一帧：位置和缩放都按进度线性插。 */
export function cameraBetween(from: Camera, to: Camera, progress: number): Camera {
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
    zoom: from.zoom + (to.zoom - from.zoom) * progress,
  };
}

// 每份镜头同时只飞一趟：新的一趟开始时停掉上一趟
const flights = new WeakMap<CameraStore, () => void>();

/**
 * 停下这份镜头正在飞的那一趟，停在半路（没在飞就什么都不做）。画布区外面直接改镜头的（⌘= ⌘- ⌘0、状态栏的缩放菜单）
 * 改之前先调它：飞行只在画布区上碰滚轮、按下指针时自己停，不停的话下一帧又被插值设回去。
 */
export function stopCameraFlight(camera: CameraStore): void {
  flights.get(camera)?.();
}

/**
 * 把镜头飞到 `to`：每帧直接改镜头（不走 React）。同一份镜头新的一趟会停掉上一趟；用户在画布区上一碰滚轮、
 * 按下指针就停在半路，镜头归用户。返回停下的函数。
 */
export function flyCamera(
  camera: CameraStore,
  to: Camera,
  options: {
    readonly area: HTMLElement | null;
    readonly size: { readonly width: number; readonly height: number };
  },
): () => void {
  stopCameraFlight(camera);
  const from = camera.get();
  const duration = flightDurationOf(from, to, options.size);
  let frameId = 0;
  let startedAt: number | undefined;
  const stop = (): void => {
    cancelAnimationFrame(frameId);
    options.area?.removeEventListener('wheel', stop, { capture: true });
    options.area?.removeEventListener('pointerdown', stop, { capture: true });
    flights.delete(camera);
  };
  const step = (now: number): void => {
    startedAt ??= now;
    const progress = Math.min(1, (now - startedAt) / duration);
    camera.set(cameraBetween(from, to, easeInOutCubic(progress)));
    if (progress < 1) {
      frameId = requestAnimationFrame(step);
      return;
    }
    stop();
  };
  options.area?.addEventListener('wheel', stop, { capture: true, passive: true });
  options.area?.addEventListener('pointerdown', stop, { capture: true });
  flights.set(camera, stop);
  frameId = requestAnimationFrame(step);
  return stop;
}
