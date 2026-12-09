import {
  cardPixelSize,
  isSameRect,
  type CardState,
  type ResizeEdge,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import { MIN_CARD_SIZE } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import {
  areaOriginOf,
  useCanvasEnvironment,
  worldAtClient,
  type CanvasEnvironment,
} from '../canvas/canvas-environment.ts';
import { useDragStore } from '../canvas/drag-store.ts';
import { closestCardElement, placeCardElement } from './card-element.ts';
import { beginPointerDrag } from './pointer-drag.ts';
import { edgesOfRect, rectOfEdges, resizedEdges, type ResizeLimits } from './resize-geometry.ts';

// 无限画布上改大小只动自己这张，四个方向都伸得到（需求 0186）；只是不能比最小尺寸小
const NO_BOUNDS = {
  left: Number.NEGATIVE_INFINITY,
  top: Number.NEGATIVE_INFINITY,
  right: Number.POSITIVE_INFINITY,
  bottom: Number.POSITIVE_INFINITY,
};

/** 卡片最小多大：插件协议里的最小格子数（4 × 3）按此刻一格多大换成像素。 */
function limitsOf(environment: CanvasEnvironment): ResizeLimits {
  const minimum = cardPixelSize(MIN_CARD_SIZE, environment.cell);
  return { bounds: NO_BOUNDS, minimum: { width: minimum.w, height: minimum.h } };
}

/** 一次改大小：按下时就把要用的都量好，拖动中只算、只写 DOM，不读布局、不走 React（需求 0186）。 */
function runResize(
  event: PointerEvent<HTMLElement>,
  resize: {
    readonly card: CardState;
    readonly edge: ResizeEdge;
    readonly element: HTMLElement;
    readonly environment: CanvasEnvironment;
  },
  effects: { readonly actions: CardActions; readonly setGridVisible: (isVisible: boolean) => void },
): void {
  const { card, edge, element, environment } = resize;
  const origin = edgesOfRect(card.rect);
  const limits = limitsOf(environment);
  const areaOrigin = areaOriginOf(environment);
  const client = (pointerEvent: { clientX: number; clientY: number }): WorldPoint =>
    worldAtClient(environment, areaOrigin, { x: pointerEvent.clientX, y: pointerEvent.clientY });
  // 按下的地方离被拖的那条边有几像素（把手有宽度）：边跟着指针挪同样的距离，不一按下就跳到指针上
  const grabbed = client(event);
  const grabbedEdge = {
    x: edge.includes('w') ? origin.left : origin.right,
    y: edge.includes('n') ? origin.top : origin.bottom,
  };
  let rect: WorldRect = card.rect;
  const finish = (): void => {
    Reflect.deleteProperty(element.dataset, 'resizing');
    effects.setGridVisible(false);
  };
  beginPointerDrag(event, {
    start: () => {
      element.dataset.resizing = 'true';
      effects.setGridVisible(true);
    },
    move: (moveEvent) => {
      // 改大小中间滚轮平移了画布，指针下的世界坐标照样算对：按此刻的镜头换算
      const now = client(moveEvent);
      const pointer = {
        x: grabbedEdge.x + now.x - grabbed.x,
        y: grabbedEdge.y + now.y - grabbed.y,
      };
      rect = rectOfEdges(resizedEdges({ origin, edge, pointer, limits }));
      placeCardElement(element, rect);
    },
    drop: () => {
      finish();
      if (isSameRect(rect, card.rect)) {
        return;
      }
      effects.actions.run(
        environment.canvas
          .dispatch('moveCard', { cardId: card.id, rect })
          .catch((error: unknown) => {
            // 被拒（比如只读窗口）时 React 的位置没变、不会重画，要自己把 DOM 改回去
            placeCardElement(element, card.rect);
            throw error;
          }),
      );
    },
    cancel: () => {
      finish();
      placeCardElement(element, card.rect);
    },
  });
}

/**
 * 拖边或角改大小（需求 0186）：边跟着指针走，四条边只沿那条边伸缩，四个角按原来的长宽比整体放大缩小；
 * 只动自己这张，盖到别的卡上也行；不小于最小尺寸。松手才交给画布模型。
 */
export function useCardResize(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  return useCallback(
    (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => {
      event.stopPropagation();
      const element = closestCardElement(event.currentTarget);
      if (element === null) {
        return;
      }
      const setGridVisible = (isGridVisible: boolean): void =>
        dragStore.getState().update({ isGridVisible });
      runResize(event, { card, edge, element, environment }, { actions, setGridVisible });
    },
    [card, actions, environment, dragStore],
  );
}
