import type { CanvasHandle, CanvasState } from '@openatelier/client-core';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useUiStore } from '../ui-store.ts';
import { columnAtScroll, type GridMetrics } from './grid-geometry.ts';

const SCROLL_SAVE_DELAY_MS = 250;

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

/** 把视口放到模型记的那一列；上次离开时也在这一列，就放回那个像素，不对齐到整列。 */
function placeViewport(
  viewport: HTMLElement,
  position: { readonly scrollCol: number; readonly remembered: number | undefined },
  metrics: GridMetrics,
): void {
  const { scrollCol, remembered } = position;
  const isStillThere =
    remembered !== undefined && columnAtScroll(remembered, metrics) === scrollCol;
  if (isStillThere) {
    viewport.scrollLeft = remembered;
  } else if (columnAtScroll(viewport.scrollLeft, metrics) !== scrollCol) {
    viewport.scrollLeft = scrollCol * metrics.colPx;
  }
}

/**
 * 横向滚动：进画布时还原上次的位置；命令改了滚动位置就跟过去；滚动停下后把位置记进画布模型。
 * 返回当前看到的第一列，以及滚动事件的处理函数。
 */
export function useCanvasScroll(options: {
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly canvas: CanvasHandle;
  readonly state: CanvasState;
  readonly metrics: GridMetrics;
  readonly onError: (message: string, error: unknown) => void;
}): { viewCol: number; currentViewCol: () => number; handleScroll: () => void } {
  const { viewportRef, canvas, state, metrics, onError } = options;
  const [viewCol, setViewCol] = useState(state.scrollCol);
  const { scrollPositions } = useUiStore().getState();
  const frameRef = useRef(0);
  const saveTimerRef = useRef(0);
  // 还没到时间记进模型的那一次；画布卸掉时（切走、打开设置）马上记，不然回来差一截
  const pendingSaveRef = useRef<(() => void) | null>(null);
  // 记下的滚动位置只在视口还没挂上时用得到；放在 ref 里，记一次位置函数不会换一个，
  // 画布的环境对象也就不会跟着换、让所有卡重画（需求 0023）
  const savedColRef = useRef(state.scrollCol);
  useLayoutEffect(() => {
    savedColRef.current = state.scrollCol;
  }, [state.scrollCol]);
  const currentViewCol = useCallback(() => {
    const viewport = viewportRef.current;
    return viewport === null ? savedColRef.current : columnAtScroll(viewport.scrollLeft, metrics);
  }, [viewportRef, metrics]);
  // 命令改了滚动位置，或者网格尺寸变了，就把视口滚过去；随后的滚动事件会更新 viewCol
  useLayoutEffect(() => {
    if (viewportRef.current !== null) {
      const remembered = scrollPositions.get(canvas.id);
      placeViewport(viewportRef.current, { scrollCol: state.scrollCol, remembered }, metrics);
    }
  }, [viewportRef, scrollPositions, canvas, state.scrollCol, metrics]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      clearTimeout(saveTimerRef.current);
      pendingSaveRef.current?.();
    },
    [],
  );
  const handleScroll = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(() => setViewCol(currentViewCol()));
    clearTimeout(saveTimerRef.current);
    scrollPositions.set(canvas.id, viewportRef.current?.scrollLeft ?? 0);
    const col = currentViewCol();
    const save = (): void => {
      pendingSaveRef.current = null;
      if (col !== canvas.getState().scrollCol) {
        canvas
          .dispatch('scrollTo', { col })
          .catch((error: unknown) => onError('没能记下滚动位置', error));
      }
    };
    pendingSaveRef.current = save;
    saveTimerRef.current = window.setTimeout(save, SCROLL_SAVE_DELAY_MS);
  }, [viewportRef, scrollPositions, canvas, currentViewCol, onError]);
  return { viewCol, currentViewCol, handleScroll };
}

function canElementScroll(element: Element, deltaY: number): boolean {
  const overflowY = getComputedStyle(element).overflowY;
  const isScroller = overflowY === 'auto' || overflowY === 'scroll';
  if (!isScroller || element.scrollHeight <= element.clientHeight + 1) {
    return false;
  }
  const canScrollDown =
    deltaY > 0 && element.scrollTop + element.clientHeight < element.scrollHeight - 1;
  const canScrollUp = deltaY < 0 && element.scrollTop > 0;
  return canScrollDown || canScrollUp;
}

function canScrollVertically(
  target: EventTarget | null,
  viewport: HTMLElement,
  deltaY: number,
): boolean {
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== viewport) {
    if (canElementScroll(element, deltaY)) {
      return true;
    }
    element = element.parentElement;
  }
  return false;
}

/** 鼠标滚轮竖着滚：卡片内容还能滚就滚内容，滚不动了转成画布横滚；按住 Shift 总是横滚画布。 */
export function useWheelToHorizontal(
  viewportRef: RefObject<HTMLDivElement | null>,
  isMaximized: boolean,
): void {
  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null || isMaximized) {
      return undefined;
    }
    const handleWheel = (event: WheelEvent): void => {
      const isMostlyVertical = Math.abs(event.deltaY) > Math.abs(event.deltaX);
      // 卡里的东西（比如页签条）已经把这一下滚轮用掉了
      if (!isMostlyVertical || event.defaultPrevented) {
        return;
      }
      if (!event.shiftKey && canScrollVertically(event.target, viewport, event.deltaY)) {
        return;
      }
      event.preventDefault();
      viewport.scrollLeft += event.deltaY;
    };
    // 要能 preventDefault，不能用被动监听
    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [viewportRef, isMaximized]);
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

/** 放大时视口不能滚，把它对齐到整列，放大的卡才正好铺满画布区。 */
export function useScrollAlignedWhileMaximized(
  viewportRef: RefObject<HTMLDivElement | null>,
  scroll: {
    readonly isMaximized: boolean;
    readonly viewCol: number;
    readonly metrics: GridMetrics;
  },
): void {
  const { isMaximized, viewCol, metrics } = scroll;
  useLayoutEffect(() => {
    if (isMaximized && viewportRef.current !== null) {
      viewportRef.current.scrollLeft = viewCol * metrics.colPx;
    }
  }, [viewportRef, isMaximized, viewCol, metrics]);
}
