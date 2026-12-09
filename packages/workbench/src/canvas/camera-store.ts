import type { Camera } from '@openatelier/client-core';

/**
 * 一张画布此刻的镜头（需求 0186）。平移、缩放时每个指针事件都要改它，所以不走 React、也不写画布模型：
 * 订阅者同步拿到新镜头，直接改 DOM 的 `transform`；停下来以后才由 {@link useCameraPersistence} 记进模型。
 */
export interface CameraStore {
  get(): Camera;
  set(camera: Camera): void;
  /** 镜头一变就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: (camera: Camera) => void): () => void;
}

/** 每张画布一份镜头，从模型里记的那个开始。 */
export function createCameraStore(initial: Camera): CameraStore {
  let current = initial;
  const listeners = new Set<(camera: Camera) => void>();
  return {
    get: () => current,
    set: (camera) => {
      const isSame =
        camera.x === current.x && camera.y === current.y && camera.zoom === current.zoom;
      if (isSame) {
        return;
      }
      current = camera;
      for (const listener of listeners) {
        listener(camera);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 世界层的 `transform`：先按镜头平移，再缩放，原点在左上角。 */
export function worldTransformOf(camera: Camera): string {
  return `translate(${String(-camera.x * camera.zoom)}px, ${String(-camera.y * camera.zoom)}px) scale(${String(camera.zoom)})`;
}
