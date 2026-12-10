import {
  cardPixelSize,
  isSameRect,
  type CardState,
  type ResizeEdge,
  type SnapEdge,
  type WorldPoint,
  type WorldRect,
} from '@openatelier/client-core';
import { MIN_CARD_SIZE, type KeyboardPlatform } from '@openatelier/sdk';
import { useKeyboardSettings } from '@openatelier/ui';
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
import { edgesOfRect, rectOfEdges, resizedEdges } from './resize-geometry.ts';
import { SnapSession } from './snap-guides.ts';

/** 卡片最小多大：插件协议里的最小格子数（4 × 3）按此刻一格多大换成像素。 */
function minimumOf(environment: CanvasEnvironment): { width: number; height: number } {
  const minimum = cardPixelSize(MIN_CARD_SIZE, environment.cell);
  return { width: minimum.w, height: minimum.h };
}

// 拖一条边时只有那条边吸对齐参考线（需求 0192）；拖角按长宽比整体缩放，吸一条边会把另一条带歪，不吸
const SIDE_SNAP_EDGES: Partial<Record<ResizeEdge, ReadonlySet<SnapEdge>>> = {
  e: new Set(['right']),
  w: new Set(['left']),
  n: new Set(['top']),
  s: new Set(['bottom']),
};

/** 吸了以后被拖的那条边挪 `offset`，对边不动。 */
function movedEdge(rect: WorldRect, edge: ResizeEdge, offset: { x: number; y: number }): WorldRect {
  const isLeft = edge === 'w';
  const isTop = edge === 'n';
  return {
    x: isLeft ? rect.x + offset.x : rect.x,
    y: isTop ? rect.y + offset.y : rect.y,
    w: isLeft ? rect.w - offset.x : rect.w + offset.x,
    h: isTop ? rect.h - offset.y : rect.h + offset.y,
  };
}

/** 一次改大小要用到的东西。 */
interface ResizeContext {
  readonly card: CardState;
  readonly edge: ResizeEdge;
  readonly element: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly platform: KeyboardPlatform;
}

/**
 * 一次改大小（需求 0186）：按下时就把要用的都量好，拖动中只算、只写 DOM，不读布局、不走 React。按下的地方离被拖的
 * 那条边有几像素（把手有宽度），边跟着指针挪同样的距离，不一按下就跳到指针上；中间镜头挪了（滚轮、平移），
 * 按此刻的镜头重算，边照样跟着指针。
 */
class ResizeSession {
  private readonly context: ResizeContext;
  private readonly areaOrigin: WorldPoint;
  private readonly grabbed: WorldPoint;
  private readonly grabbedEdge: WorldPoint;
  private client: WorldPoint;
  private rect: WorldRect;
  private snapping: SnapSession | undefined;
  private stopFollowingCamera = (): void => undefined;

  constructor(
    context: ResizeContext,
    down: { readonly clientX: number; readonly clientY: number },
  ) {
    this.context = context;
    this.areaOrigin = areaOriginOf(context.environment);
    this.client = { x: down.clientX, y: down.clientY };
    this.grabbed = this.pointerInWorld();
    const origin = edgesOfRect(context.card.rect);
    this.grabbedEdge = {
      x: context.edge.includes('w') ? origin.left : origin.right,
      y: context.edge.includes('n') ? origin.top : origin.bottom,
    };
    this.rect = context.card.rect;
  }

  begin(): void {
    const { card, element, environment, platform } = this.context;
    element.dataset.resizing = 'true';
    this.snapping = new SnapSession(environment, {
      except: card.id,
      platform,
      onToggle: () => this.follow(),
    });
    this.stopFollowingCamera = this.context.environment.camera.subscribe(() => this.follow());
  }

  moveTo(event: MouseEvent): void {
    this.client = { x: event.clientX, y: event.clientY };
    this.snapping?.followModifiers(event);
    this.follow();
  }

  /** 松手或取消：不再跟着镜头，擦掉参考线。 */
  stop(): void {
    this.stopFollowingCamera();
    this.snapping?.stop();
    Reflect.deleteProperty(this.context.element.dataset, 'resizing');
  }

  /** 把新的大小写进模型；没变返回 `undefined`。被拒时把 DOM 改回去（React 的位置没变、不会重画）。 */
  commit(): Promise<unknown> | undefined {
    const { card, element, environment } = this.context;
    if (isSameRect(this.rect, card.rect)) {
      return undefined;
    }
    return environment.canvas
      .dispatch('moveCard', { cardId: card.id, rect: this.rect })
      .catch((error: unknown) => {
        placeCardElement(element, card.rect);
        throw error;
      });
  }

  restore(): void {
    placeCardElement(this.context.element, this.context.card.rect);
  }

  private pointerInWorld(): WorldPoint {
    return worldAtClient(this.context.environment, this.areaOrigin, this.client);
  }

  private follow(): void {
    const { card, edge, element, environment } = this.context;
    const now = this.pointerInWorld();
    const pointer = {
      x: this.grabbedEdge.x + now.x - this.grabbed.x,
      y: this.grabbedEdge.y + now.y - this.grabbed.y,
    };
    const origin = edgesOfRect(card.rect);
    const minimum = minimumOf(environment);
    const resized = rectOfEdges(resizedEdges({ origin, edge, pointer, minimum }));
    this.rect = this.snapped(resized, minimum);
    placeCardElement(element, this.rect);
  }

  /** 被拖的那条边吸上对齐参考线；拖角、吸了以后小于最小尺寸就不吸。 */
  private snapped(resized: WorldRect, minimum: { width: number; height: number }): WorldRect {
    const { edge } = this.context;
    const edges = SIDE_SNAP_EDGES[edge];
    if (edges === undefined || this.snapping === undefined) {
      return resized;
    }
    const next = movedEdge(resized, edge, this.snapping.snap(resized, edges));
    if (next.w < minimum.width || next.h < minimum.height) {
      this.snapping.clear();
      return resized;
    }
    return next;
  }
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
  const { platform } = useKeyboardSettings();
  return useCallback(
    (event: PointerEvent<HTMLElement>, edge: ResizeEdge) => {
      event.stopPropagation();
      const element = closestCardElement(event.currentTarget);
      if (element === null) {
        return;
      }
      const session = new ResizeSession({ card, edge, element, environment, platform }, event);
      const setGridVisible = (isGridVisible: boolean): void =>
        dragStore.getState().update({ isGridVisible });
      beginPointerDrag(event, {
        start: () => {
          session.begin();
          setGridVisible(true);
        },
        move: (moveEvent) => session.moveTo(moveEvent),
        drop: () => {
          session.stop();
          setGridVisible(false);
          const command = session.commit();
          if (command !== undefined) {
            actions.run(command);
          }
        },
        cancel: () => {
          session.stop();
          setGridVisible(false);
          session.restore();
        },
      });
    },
    [card, actions, environment, dragStore, platform],
  );
}
