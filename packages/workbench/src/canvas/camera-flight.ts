import {
  cameraBetween,
  easeInOutCubic,
  flightDurationOf,
  type Camera,
} from '@openatelier/client-core';
import type { CameraStore } from './camera-store.ts';

// 镜头飞过去（设计第 3.1 节）：每帧怎么插、飞多久都在 client-core 的 layout/camera.ts，这里只管每帧改镜头、用户一碰就停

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
  const flight = { from, to, area: options.size };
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
    camera.set(cameraBetween(flight, easeInOutCubic(progress)));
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
