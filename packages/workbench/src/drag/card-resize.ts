import {
  cardsBesides,
  clampResize,
  isOnGrid,
  isSameGridRect,
  pushWithinLayer,
  rectsOfStatus,
  resizeOnGrid,
  rightEdgeOf,
  VISIBLE_COLS,
  type CardState,
  type GridCell,
  type GridRect,
  type ResizeEdge,
} from '@openatelier/client-core';
import { GRID_ROWS, MIN_CARD_SIZE, type CardId } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import type { FloatCard, GridCard } from '../canvas/card-layers.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import {
  NO_PUSHED_RECTS,
  pushedRectsOf,
  useDragStore,
  type DragState,
} from '../canvas/drag-store.ts';
import {
  boxOfPixels,
  CARD_GAP,
  isSamePixelRect,
  pixelsOfBox,
  rectNearPixels,
  rectToPixels,
  type GridMetrics,
  type PixelRect,
} from '../canvas/grid-geometry.ts';
import { closestCardElement, placeCardElement, settleCardElement } from './card-element.ts';
import { beginPointerDrag } from './pointer-drag.ts';
import {
  edgesOfPixels,
  pixelsOfEdges,
  resizedEdges,
  type BoxSize,
  type ResizeLimits,
} from './resize-geometry.ts';

/** 缩放一张卡要用到的东西：被拖的元素、算坐标用的那一层、能伸到哪、松手怎么提交。 */
interface ResizeRun {
  readonly element: HTMLElement;
  /** 坐标原点：普通卡是滚动容器，固定卡和悬浮卡是画布区。 */
  readonly space: HTMLElement;
  readonly isSpaceScrolled: boolean;
  readonly origin: PixelRect;
  readonly limits: ResizeLimits;
  readonly edge: ResizeEdge;
  /**
   * 拖动中每一步被顶开、被缩小的卡该画在哪；吸附到的格子没变时返回 `undefined`（预览不用动）。
   * 悬浮的卡不挤别人，总是 `undefined`。
   */
  readonly follow: (pixels: PixelRect) => ReadonlyMap<CardId, GridRect> | undefined;
  /** 把最终的像素位置写进模型；大小没变时返回 `undefined`，卡回原样。 */
  readonly commit: (pixels: PixelRect) => Promise<unknown> | undefined;
}

function minimumPixels(metrics: GridMetrics): BoxSize {
  return {
    width: MIN_CARD_SIZE.w * metrics.colPx - CARD_GAP,
    height: MIN_CARD_SIZE.h * metrics.rowPx - CARD_GAP,
  };
}

// 双击边或角往空白处伸：固定的卡按屏幕算，不能伸出画布区；滚动画布往右无限延伸，照界面稿 extendEdge：
// 伸到当前这一屏的右边，或者更右边那张卡的右边
function rightLimitOf(card: GridCard, environment: CanvasEnvironment): number {
  if (card.status === 'pinned') {
    return VISIBLE_COLS;
  }
  const { cards } = environment.canvas.getState();
  const viewEnd = environment.currentViewCol() + VISIBLE_COLS;
  return Math.max(rightEdgeOf(rectsOfStatus(cards, 'normal')), viewEnd);
}

function neighborsOf(card: GridCard, environment: CanvasEnvironment): GridRect[] {
  return cardsBesides(environment.canvas.getState().cards, card).map((other) => other.rect);
}

/**
 * 占网格的卡缩放时边能拖到哪：四个方向各往最远处推一次，看 {@link resizeOnGrid} 停在哪。
 * 左右按挤占算（普通卡往右没有尽头），上下碰到邻居就停。
 */
function gridLimits(
  card: GridCard,
  cards: readonly CardState[],
  metrics: GridMetrics,
): ResizeLimits {
  const reach = (edge: ResizeEdge, target: GridCell): GridRect =>
    resizeOnGrid(cards, card, { edge, target });
  const left = reach('w', { col: 0, row: 0 }).col;
  const top = reach('n', { col: 0, row: 0 }).row;
  const below = reach('s', { col: 0, row: GRID_ROWS });
  const right = reach('e', { col: Infinity, row: 0 });
  const room = {
    col: left,
    row: top,
    w: right.col + right.w - left,
    h: below.row + below.h - top,
  };
  return {
    bounds: edgesOfPixels(rectToPixels(room, metrics)),
    minimum: minimumPixels(metrics),
  };
}

/** 悬浮的卡能伸到哪：整个画布区，没有邻居的概念。 */
function floatLimits(environment: CanvasEnvironment): ResizeLimits {
  const { width, height } = environment.areaSize;
  return {
    bounds: { left: 0, top: 0, right: width, bottom: height },
    minimum: minimumPixels(environment.metrics),
  };
}

/** 被拖的那条边或那个角吸到哪个网格线交点：拖动中算预览、松手发命令都从这里交给 `resizeOnGrid`。 */
function snappedTarget(edge: ResizeEdge, pixels: PixelRect, metrics: GridMetrics): GridCell {
  const snapped = rectNearPixels(pixels, metrics);
  return {
    col: edge.includes('w') ? snapped.col : snapped.col + snapped.w,
    row: edge.includes('n') ? snapped.row : snapped.row + snapped.h,
  };
}

function pointerInSpace(
  event: { readonly clientX: number; readonly clientY: number },
  run: ResizeRun,
): { x: number; y: number } {
  const bounds = run.space.getBoundingClientRect();
  const scrollLeft = run.isSpaceScrolled ? run.space.scrollLeft : 0;
  return { x: event.clientX - bounds.left + scrollLeft, y: event.clientY - bounds.top };
}

// 拖动中按像素走：卡的边跟着指针，不吸附格子；松手才吸附并发命令
function runResize(
  event: PointerEvent<HTMLElement>,
  run: ResizeRun,
  effects: { readonly actions: CardActions; readonly drag: DragState },
): void {
  const origin = edgesOfPixels(run.origin);
  let pixels = run.origin;
  const endResizing = (): void => {
    run.element.dataset.resizing = 'false';
  };
  // 被顶开、被缩小的卡收回原位或者交给模型：网格点淡出、挤占预览撤掉
  const settle = (): void => {
    effects.drag.update({ isGridVisible: false, pushedRects: NO_PUSHED_RECTS });
  };
  const restore = (): void => {
    endResizing();
    settle();
    placeCardElement(run.element, run.origin);
  };
  beginPointerDrag(event, {
    start: () => {
      run.element.dataset.resizing = 'true';
      effects.drag.update({ isGridVisible: true });
    },
    move: (moveEvent) => {
      const pointer = pointerInSpace(moveEvent, run);
      pixels = pixelsOfEdges(resizedEdges({ origin, edge: run.edge, pointer, limits: run.limits }));
      placeCardElement(run.element, pixels);
      const pushedRects = run.follow(pixels);
      if (pushedRects !== undefined) {
        effects.drag.update({ pushedRects });
      }
    },
    drop: () => {
      const command = run.commit(pixels);
      if (command === undefined) {
        placeCardElement(run.element, run.origin);
      }
      // 先把眼前的位置结算掉再恢复过渡，卡才不会先闪回按下时的大小
      settleCardElement(run.element);
      endResizing();
      if (command === undefined) {
        settle();
        return;
      }
      // 被挤开的卡留在预览位置，等命令落地再收；命令被拒时 React 的位置没变、不会重画，要自己把 DOM 改回去
      effects.actions.run(
        command
          .catch((error: unknown) => {
            placeCardElement(run.element, run.origin);
            throw error;
          })
          .finally(settle),
      );
    },
    cancel: restore,
  });
}

/** 缩放卡片的两种方式。 */
export interface CardResizing {
  /** 拖边或角：拖动中卡的边按像素跟着指针走，碰到邻居或画布边就停；松手吸附到格线并发命令。 */
  readonly startResize: (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => void;
  /** 双击边或角：往空白处一直伸到碰到邻居或画布边。 */
  readonly extendEdge: (edge: ResizeEdge) => void;
}

function farTarget(rect: GridRect, edge: ResizeEdge, rightLine: number): GridCell {
  const right = edge.includes('e') ? rightLine : rect.col + rect.w;
  const bottom = edge.includes('s') ? GRID_ROWS : rect.row + rect.h;
  return { col: edge.includes('w') ? 0 : right, row: edge.includes('n') ? 0 : bottom };
}

/** 被拖的那个把手：拖的是哪个角或哪条边、卡的元素。 */
interface ResizeHandle {
  readonly element: HTMLElement;
  readonly edge: ResizeEdge;
}

function gridResizeRun(
  card: GridCard,
  environment: CanvasEnvironment,
  handle: ResizeHandle,
): ResizeRun | undefined {
  const { element, edge } = handle;
  const space =
    card.status === 'pinned' ? environment.areaRef.current : environment.viewportRef.current;
  if (space === null) {
    return undefined;
  }
  const { metrics } = environment;
  // 按下那一刻的卡：边界、挤占预览都按它算，跟松手后模型算出来的一样
  const cards = environment.canvas.getState().cards;
  const resizedTo = (target: GridCell): GridRect => resizeOnGrid(cards, card, { edge, target });
  let previewTarget: GridCell | undefined;
  let previewRect = card.rect;
  return {
    element,
    space,
    isSpaceScrolled: card.status === 'normal',
    origin: rectToPixels(card.rect, metrics),
    limits: gridLimits(card, cards, metrics),
    edge,
    follow: (pixels) => {
      // 吸到的格线没变就什么都不用算：往左伸时 resizeOnGrid 要逐列试挤占，不值得每次指针移动都跑
      const target = snappedTarget(edge, pixels, metrics);
      const isSameTarget = previewTarget?.col === target.col && previewTarget.row === target.row;
      if (isSameTarget) {
        return undefined;
      }
      previewTarget = target;
      const rect = resizedTo(target);
      if (isSameGridRect(rect, previewRect)) {
        return undefined;
      }
      previewRect = rect;
      const pushed = pushWithinLayer(cards, card, { kind: 'resize', rect });
      return pushed === undefined ? NO_PUSHED_RECTS : pushedRectsOf(pushed, card.id);
    },
    commit: (pixels) => {
      const rect = resizedTo(snappedTarget(edge, pixels, metrics));
      if (isSameGridRect(rect, card.rect)) {
        return undefined;
      }
      placeCardElement(element, rectToPixels(rect, metrics));
      return environment.canvas.dispatch('resizeCard', { cardId: card.id, rect });
    },
  };
}

function floatResizeRun(
  card: FloatCard,
  environment: CanvasEnvironment,
  handle: ResizeHandle,
): ResizeRun | undefined {
  const space = environment.areaRef.current;
  if (space === null) {
    return undefined;
  }
  const origin = pixelsOfBox(card.box, environment.areaSize);
  return {
    element: handle.element,
    space,
    isSpaceScrolled: false,
    origin,
    limits: floatLimits(environment),
    follow: () => undefined,
    edge: handle.edge,
    commit: (pixels) => {
      if (isSamePixelRect(pixels, origin)) {
        return undefined;
      }
      return environment.canvas.dispatch('floatCard', {
        cardId: card.id,
        box: boxOfPixels(pixels, environment.areaSize),
      });
    },
  };
}

function extendGridEdge(
  card: GridCard,
  environment: CanvasEnvironment,
  edge: ResizeEdge,
): Promise<unknown> {
  const rightLimit = rightLimitOf(card, environment);
  const rect = clampResize({
    original: card.rect,
    edge,
    target: farTarget(card.rect, edge, rightLimit),
    others: neighborsOf(card, environment),
    rightLimit,
  });
  return environment.canvas.dispatch('resizeCard', { cardId: card.id, rect });
}

// 悬浮的卡没有邻居，双击就把被拖的那条边推到画布区的边上
function extendFloatEdge(
  card: FloatCard,
  environment: CanvasEnvironment,
  edge: ResizeEdge,
): Promise<unknown> {
  const origin = edgesOfPixels(pixelsOfBox(card.box, environment.areaSize));
  const { bounds } = floatLimits(environment);
  const stretched = {
    left: edge.includes('w') ? bounds.left : origin.left,
    right: edge.includes('e') ? bounds.right : origin.right,
    top: edge.includes('n') ? bounds.top : origin.top,
    bottom: edge.includes('s') ? bounds.bottom : origin.bottom,
  };
  return environment.canvas.dispatch('floatCard', {
    cardId: card.id,
    box: boxOfPixels(pixelsOfEdges(stretched), environment.areaSize),
  });
}

/** 缩放卡片：普通卡和固定卡松手时吸附到格子，悬浮的卡从头到尾按像素算。 */
export function useCardResize(card: CardState, actions: CardActions): CardResizing {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  const startResize = useCallback(
    (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => {
      event.stopPropagation();
      const element = closestCardElement(event.currentTarget);
      if (element === null) {
        return;
      }
      const handle = { element, edge };
      const run = isOnGrid(card)
        ? gridResizeRun(card, environment, handle)
        : floatResizeRun(card, environment, handle);
      if (run !== undefined) {
        runResize(event, run, { actions, drag: dragStore.getState() });
      }
    },
    [card, actions, environment, dragStore],
  );
  const extendEdge = useCallback(
    (edge: ResizeEdge) => {
      actions.run(
        isOnGrid(card)
          ? extendGridEdge(card, environment, edge)
          : extendFloatEdge(card, environment, edge),
      );
    },
    [card, actions, environment],
  );
  return { startResize, extendEdge };
}
