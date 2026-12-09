import {
  canvasViewOf,
  type AreaSize,
  type Camera,
  type CanvasHandle,
  type CardState,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CanvasId, CardId } from '@openatelier/sdk';
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { worldTransformOf, type CameraStore } from './camera-store.ts';
import { viewAreaOf } from './canvas-environment.ts';
import { cardIdsInView, cardIdsToDraw, isSameIds } from './visible-cards.ts';

// 镜头停下多久才记进画布模型、报给运行时：照 OpenCove 判定「视口交互停稳」的 220 毫秒（设计第 4 节第 19 条）
export const CAMERA_SETTLE_MS = 220;
// 停下多久去掉 will-change，让浏览器按新的大小重新画字、不发糊（设计第 3.4 节）
const RASTER_SETTLE_MS = 180;

/** 元素的像素大小，窗口变了就跟着变。 */
export function useElementSize(ref: RefObject<HTMLElement | null>): {
  width: number;
  height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return undefined;
    }
    setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * 放大时按 Esc 还原。菜单、确认框、拖动在捕获阶段先拿到 Esc，它们开着时不会走到这里；卡片里面处理过的 Esc
 * （`preventDefault` 过，比如退出卡里的搜索框）也不还原，按键先归里层（需求 0025）。
 */
export function useEscapeToRestore(
  canvas: CanvasHandle,
  isMaximized: boolean,
  onError: (message: string, error: unknown) => void,
): void {
  useEffect(() => {
    if (!isMaximized) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        canvas
          .dispatch('maximizeCard', { cardId: null })
          .catch((error: unknown) => onError('没能还原放大的卡', error));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canvas, isMaximized, onError]);
}

/**
 * 世界层跟着镜头走：镜头一变就直接写 `transform`，不经过 React（需求 0186：平移、缩放不走 React）。动着的时候加
 * `will-change: transform` 让它单独一层，停下 {@link RASTER_SETTLE_MS} 去掉，字才会按新的大小重画清楚。
 * 不用 CSS 过渡：Monaco 一类编辑器在祖先同时有 transition 和 scale 时会卡死（设计第 3.4 节）。
 */
export function useWorldTransform(
  worldRef: RefObject<HTMLDivElement | null>,
  camera: CameraStore,
): void {
  useLayoutEffect(() => {
    const world = worldRef.current;
    if (world === null) {
      return undefined;
    }
    world.style.transform = worldTransformOf(camera.get());
    let settleTimer = 0;
    const unsubscribe = camera.subscribe((next) => {
      world.style.transform = worldTransformOf(next);
      world.style.willChange = 'transform';
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        world.style.willChange = '';
      }, RASTER_SETTLE_MS);
    });
    return () => {
      clearTimeout(settleTimer);
      unsubscribe();
    };
  }, [worldRef, camera]);
}

function isSameCamera(first: Camera, second: Camera): boolean {
  return first.x === second.x && first.y === second.y && first.zoom === second.zoom;
}

/**
 * 镜头和画布模型对上（需求 0186）：镜头停下 {@link CAMERA_SETTLE_MS} 后记进模型（`setCamera`），画布卸掉时（切走、打开设置）
 * 马上记；模型里的镜头被别处改了（测试钩子、重新读存储），镜头跟过去。自己刚记进去的那一份不算「别处改的」。
 */
export function useCameraPersistence(
  canvas: CanvasHandle,
  camera: CameraStore,
  onError: (message: string, error: unknown) => void,
): void {
  useEffect(() => {
    let written = canvas.getState().camera;
    let saveTimer = 0;
    const save = (): void => {
      const next = camera.get();
      if (isSameCamera(next, canvas.getState().camera)) {
        return;
      }
      written = next;
      canvas
        .dispatch('setCamera', { camera: next })
        .catch((error: unknown) => onError('没能记下镜头', error));
    };
    const stopWatchingCamera = camera.subscribe(() => {
      clearTimeout(saveTimer);
      saveTimer = window.setTimeout(save, CAMERA_SETTLE_MS);
    });
    const stopWatchingModel = canvas.subscribe(() => {
      const stored = canvas.getState().camera;
      if (!isSameCamera(stored, written) && !isSameCamera(stored, camera.get())) {
        written = stored;
        camera.set(stored);
      }
    });
    return () => {
      stopWatchingCamera();
      stopWatchingModel();
      clearTimeout(saveTimer);
      save();
    };
  }, [canvas, camera, onError]);
}

/** {@link useDrawnCards} 的输入。 */
interface DrawnCardsInput {
  readonly runtime: WorkbenchRuntime;
  readonly canvasId: CanvasId;
  readonly cards: readonly CardState[];
  readonly camera: CameraStore;
  readonly areaSize: AreaSize;
  /** 画布区顶上被红绿灯那块占掉多高，见 `CanvasEnvironment.viewInsetTop`。 */
  readonly viewInsetTop: number;
  /** 不管在不在眼前都要画的（放大的、拖着的、选中的）。 */
  readonly kept: ReadonlySet<CardId>;
}

/**
 * 要画出来的卡（需求 0186，0023 的二维版）：镜头一动就算一遍，跟上一次一样就不重画；顺带告诉运行时哪些卡露在视口里
 * （暂停、恢复页签的模型），镜头停下后报一次镜头和画布区大小（新开的卡在眼前找空位）。
 */
export function useDrawnCards(input: DrawnCardsInput): ReadonlySet<CardId> {
  const { runtime, canvasId, cards, camera, areaSize, viewInsetTop, kept } = input;
  const [drawn, setDrawn] = useState<ReadonlySet<CardId>>(() => new Set());
  useLayoutEffect(() => {
    let lastDrawn: CardId[] = [];
    let lastInView: CardId[] | undefined;
    let reportTimer = 0;
    const update = (current: Camera): void => {
      const { viewport } = canvasViewOf(current, areaSize);
      const nextDrawn = cardIdsToDraw(cards, viewport, kept);
      if (!isSameIds(nextDrawn, lastDrawn)) {
        lastDrawn = nextDrawn;
        setDrawn(new Set(nextDrawn));
      }
      const inView = cardIdsInView(cards, viewport);
      if (lastInView === undefined || !isSameIds(inView, lastInView)) {
        lastInView = inView;
        runtime.setVisibleCards(canvasId, inView);
      }
    };
    // 报给运行时的「一屏」是红绿灯那一条下面的那块：新卡从那里找空位，格子按它的高算（需求 0197）
    const report = (): void => {
      const current = camera.get();
      runtime.setViewport(canvasId, {
        camera: { ...current, y: current.y + viewInsetTop / current.zoom },
        area: viewAreaOf(areaSize, viewInsetTop),
      });
    };
    update(camera.get());
    report();
    const unsubscribe = camera.subscribe((current) => {
      update(current);
      clearTimeout(reportTimer);
      reportTimer = window.setTimeout(report, CAMERA_SETTLE_MS);
    });
    return () => {
      clearTimeout(reportTimer);
      unsubscribe();
    };
  }, [runtime, canvasId, cards, camera, areaSize, viewInsetTop, kept]);
  return drawn;
}
