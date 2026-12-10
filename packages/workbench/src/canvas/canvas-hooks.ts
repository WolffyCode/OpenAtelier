import {
  canvasViewOf,
  cardIdsInView,
  cardIdsWanted,
  isSameIds,
  mountNextWaiting,
  nextUnmountAt,
  NO_DRAWN_CARDS,
  screenViewOf,
  SETTLE_AFTER_ZOOM_MS,
  settleDrawnCards,
  unmountLongParked,
  type AreaSize,
  type Camera,
  type CanvasHandle,
  type CardState,
  type DrawnCards,
  type WorkbenchRuntime,
} from '@openatelier/client-core';
import type { CanvasId, CardId } from '@openatelier/sdk';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { worldTransformOf, type CameraStore } from './camera-store.ts';

// 镜头停下多久才记进画布模型、报给运行时：照 OpenCove 判定「视口交互停稳」的 220 毫秒（设计第 4 节第 19 条）
export const CAMERA_SETTLE_MS = 220;
/** 镜头停下多久去掉 will-change，让浏览器按新的大小重新画字、不发糊（设计第 3.4 节）。 */
export const RASTER_SETTLE_MS = 180;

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

/** 还原放大着的那张卡：按 Esc、放大时按着 ⌃ 或 ⌘ 滚轮（需求 0217）都走这一条。 */
export function restoreMaximized(
  canvas: CanvasHandle,
  onError: (message: string, error: unknown) => void,
): void {
  canvas
    .dispatch('maximizeCard', { cardId: null })
    .catch((error: unknown) => onError('没能还原放大的卡', error));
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
        restoreMaximized(canvas, onError);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canvas, isMaximized, onError]);
}

// 镜头动着的时候世界层上的标记（`data-camera-moving`），卡片的样式按它在动的时候省掉一些开销（card.module.css）
const CAMERA_MOVING_ATTRIBUTE = 'cameraMoving';

/**
 * 世界层跟着镜头走：镜头一变就直接写 `transform`，不经过 React（需求 0186：平移、缩放不走 React）。动着的时候加
 * `will-change: transform` 让它单独一层、标上 `data-camera-moving`，停下 {@link RASTER_SETTLE_MS} 一起去掉，字才会按新的大小重画清楚。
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
      world.dataset[CAMERA_MOVING_ATTRIBUTE] = 'true';
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        world.style.willChange = '';
        Reflect.deleteProperty(world.dataset, CAMERA_MOVING_ATTRIBUTE);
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

// 镜头动了的结算：没有要马上挂的
const NOTHING: ReadonlySet<CardId> = new Set();

/** 挂卡的节拍：结算出来的交给 React；排队的每帧挂一张，藏着的到点卸掉。 */
interface DrawnCardsPacer {
  readonly current: () => DrawnCards;
  readonly commit: (next: DrawnCards) => void;
  readonly stop: () => void;
}

function createDrawnCardsPacer(
  drawnRef: { current: DrawnCards },
  setDrawn: (next: DrawnCards) => void,
): DrawnCardsPacer {
  let unmountTimer = 0;
  let mountFrame = 0;
  const commit = (next: DrawnCards): void => {
    if (next !== drawnRef.current) {
      drawnRef.current = next;
      setDrawn(next);
    }
    if (mountFrame === 0 && next.waiting.length > 0) {
      mountFrame = requestAnimationFrame(() => {
        mountFrame = 0;
        commit(mountNextWaiting(drawnRef.current));
      });
    }
    clearTimeout(unmountTimer);
    const unmountAt = nextUnmountAt(next);
    if (unmountAt !== undefined) {
      unmountTimer = window.setTimeout(
        () => commit(unmountLongParked(drawnRef.current, Date.now())),
        unmountAt - Date.now(),
      );
    }
  };
  return {
    current: () => drawnRef.current,
    commit,
    stop: () => {
      clearTimeout(unmountTimer);
      cancelAnimationFrame(mountFrame);
    },
  };
}

/** {@link createCardSettler} 的输入：这一次 effect 看到的卡和画布区，挂卡的节拍，缩放结算到点的时刻（跨 effect 记着）。 */
interface CardSettlerInput {
  readonly cards: readonly CardState[];
  readonly areaSize: AreaSize;
  readonly kept: ReadonlySet<CardId>;
  readonly camera: CameraStore;
  readonly pacer: DrawnCardsPacer;
  readonly zoomSettleAtRef: { current: number | undefined };
}

/** 结算挂哪些卡：开始时、镜头动时。 */
interface CardSettler {
  /** effect 开始：还在等缩放停下就接着等，挂着的照旧，只把 `mountNow` 里此刻在眼前的挂上；不然马上结算。 */
  readonly start: (mountNow: ReadonlySet<CardId>) => void;
  /** 镜头动了：平移马上结算；缩放就等停下 {@link SETTLE_AFTER_ZOOM_MS} 再结算。 */
  readonly follow: (current: Camera, isZooming: boolean) => void;
  readonly stop: () => void;
}

/**
 * 一次 effect 里怎么结算挂哪些卡（需求 0193）。缩放结算到点的时刻记在 `zoomSettleAtRef` 里：缩放到一半时卡片变了、effect 重来，
 * 也接着等到那一刻，不按半路的镜头提前结算（A2：缩放过程中不改挂哪些卡）。
 */
function createCardSettler(input: CardSettlerInput): CardSettler {
  const { cards, areaSize, kept, camera, pacer, zoomSettleAtRef } = input;
  const onCanvas = new Set(cards.map((card) => card.id));
  let settleTimer = 0;
  const wantedAt = (current: Camera): CardId[] =>
    cardIdsWanted(cards, canvasViewOf(current, areaSize).viewport, kept);
  const settle = (wanted: readonly CardId[], mountNow: ReadonlySet<CardId>): void => {
    pacer.commit(
      settleDrawnCards(pacer.current(), wanted, { now: Date.now(), mountNow, onCanvas }),
    );
  };
  const settleAfterZoom = (delay: number): void => {
    clearTimeout(settleTimer);
    zoomSettleAtRef.current = Date.now() + delay;
    settleTimer = window.setTimeout(() => {
      zoomSettleAtRef.current = undefined;
      settle(wantedAt(camera.get()), NOTHING);
    }, delay);
  };
  return {
    start: (mountNow) => {
      const dueAt = zoomSettleAtRef.current;
      if (dueAt === undefined) {
        settle(wantedAt(camera.get()), mountNow);
        return;
      }
      const arrivedInView = wantedAt(camera.get()).filter((id) => mountNow.has(id));
      settle([...new Set([...pacer.current().shown, ...arrivedInView])], mountNow);
      settleAfterZoom(Math.max(0, dueAt - Date.now()));
    },
    follow: (current, isZooming) => {
      if (isZooming) {
        settleAfterZoom(SETTLE_AFTER_ZOOM_MS);
        return;
      }
      clearTimeout(settleTimer);
      zoomSettleAtRef.current = undefined;
      settle(wantedAt(current), NOTHING);
    },
    stop: () => clearTimeout(settleTimer),
  };
}

/**
 * 挂哪些卡（需求 0186、0193，规则在 client-core 的 `layout/culling.ts`）：平移时马上结算，镜头带进来的卡每帧挂一张；
 * 缩放过程中不动，停下 {@link SETTLE_AFTER_ZOOM_MS} 再结算（缩放到一半时卡片变了也接着等，不提前结算）；卡片本身变了（新开、关掉、选中、
 * 拖起来），新来的和一直要画的马上挂；关掉的卡直接丢掉，不藏。
 * 离开的卡先藏着，藏够 30 秒才卸。露在视口里的卡镜头一动就报给运行时（暂停、恢复页签的模型），
 * 镜头停下后再报一次「一屏」的镜头和大小（新开的卡在眼前找空位）：有红绿灯时是那一条下面的那块（需求 0197）。
 */
export function useDrawnCards(input: DrawnCardsInput): DrawnCards {
  const { runtime, canvasId, cards, camera, areaSize, viewInsetTop, kept } = input;
  const [drawn, setDrawn] = useState<DrawnCards>(NO_DRAWN_CARDS);
  // 定时器和帧回调里要读最新的一份，不能等 React 重画；画布的卡变了、effect 重来时也接着用
  const drawnRef = useRef<DrawnCards>(NO_DRAWN_CARDS);
  // 上一次结算时画布上有哪些卡：卡片变了以后，只有新来的马上挂（第一次画时是 undefined：全部马上挂）
  const knownIdsRef = useRef<ReadonlySet<CardId> | undefined>(undefined);
  // 缩放停下后的那次结算什么时候到点（Date.now() 的毫秒）；没有在等的是 undefined。effect 重来也接着等，不按半路的镜头提前结算
  const zoomSettleAtRef = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const pacer = createDrawnCardsPacer(drawnRef, setDrawn);
    // 画布区第一次量出大小之前（刚挂上、切画布回来时是 0 × 0）什么都看不见：量出来以后才算第一次画，全部马上挂
    const isMeasured = areaSize.width > 0 && areaSize.height > 0;
    const known = isMeasured ? knownIdsRef.current : undefined;
    const arrived = cards.filter((card) => known === undefined || !known.has(card.id));
    if (isMeasured) {
      knownIdsRef.current = new Set(cards.map((card) => card.id));
    }
    // 卡片本身变了：新来的和一直要画的马上挂，别的照旧每帧一张；缩放到一半时画布模型变了也不一下挂一片
    const mountNow = new Set([...kept, ...arrived.map((card) => card.id)]);
    let lastInView: CardId[] | undefined;
    let lastZoom = camera.get().zoom;
    let reportTimer = 0;
    const settler = createCardSettler({ cards, areaSize, kept, camera, pacer, zoomSettleAtRef });
    const reportInView = (current: Camera): void => {
      const inView = cardIdsInView(cards, canvasViewOf(current, areaSize).viewport);
      if (lastInView === undefined || !isSameIds(inView, lastInView)) {
        lastInView = inView;
        runtime.setVisibleCards(canvasId, inView);
      }
    };
    const report = (): void =>
      runtime.setViewport(canvasId, screenViewOf(camera.get(), areaSize, viewInsetTop));
    settler.start(mountNow);
    reportInView(camera.get());
    report();
    const unsubscribe = camera.subscribe((current) => {
      reportInView(current);
      const isZooming = current.zoom !== lastZoom;
      lastZoom = current.zoom;
      settler.follow(current, isZooming);
      clearTimeout(reportTimer);
      reportTimer = window.setTimeout(report, CAMERA_SETTLE_MS);
    });
    return () => {
      clearTimeout(reportTimer);
      settler.stop();
      pacer.stop();
      unsubscribe();
    };
  }, [runtime, canvasId, cards, camera, areaSize, viewInsetTop, kept]);
  return drawn;
}
