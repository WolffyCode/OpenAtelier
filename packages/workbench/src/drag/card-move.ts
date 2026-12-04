import {
  cardsBesides,
  isOnGrid,
  pushAside,
  type CardState,
  type GridRect,
  type PlacedCard,
} from '@openatelier/client-core';
import { GRID_ROWS, type CardId } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import type { GridCard } from '../canvas/card-layers.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { NO_PUSHED_RECTS, useDragStore, type DragState } from '../canvas/drag-store.ts';
import {
  cellNearestToCardCorner,
  isSameGridRect,
  rectToPixels,
  type PixelRect,
} from '../canvas/grid-geometry.ts';
import { closestCardElement, placeCardElement, settleCardElement } from './card-element.ts';
import { startEdgeAutoScroll } from './auto-scroll.ts';
import { mergeTargetAt } from './drop-targets.ts';
import { useFloatMove } from './float-move.ts';
import { beginPointerDrag } from './pointer-drag.ts';

/** 松手时这次拖动要做的事：并进别的卡，或者挪到某一块（挤开压住的卡）。 */
type MoveTarget =
  | { readonly kind: 'merge'; readonly cardId: CardId }
  | { readonly kind: 'rect'; readonly rect: GridRect };

/** 一次拖动卡片要用到的东西。 */
interface MoveContext {
  readonly card: GridCard;
  readonly element: HTMLElement;
  /** 坐标原点：普通卡是滚动容器，固定卡是画布区。 */
  readonly space: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly dragStore: StoreApi<DragState>;
}

// 画布区的位置和标题栏高度：合并命中按模型位置算，要用它们把网格坐标换成屏幕坐标
function screenOf(context: MoveContext): {
  areaOrigin: { left: number; top: number };
  headerHeight: number;
} {
  const area = context.environment.areaRef.current?.getBoundingClientRect();
  const header = context.element.querySelector('[data-card-header]')?.getBoundingClientRect();
  return {
    areaOrigin: { left: area?.left ?? 0, top: area?.top ?? 0 },
    headerHeight: header?.height ?? 0,
  };
}

function pushedRectsOf(pushed: readonly PlacedCard[], movingId: CardId): Map<CardId, GridRect> {
  const rects = new Map<CardId, GridRect>();
  for (const placed of pushed) {
    if (placed.id !== movingId) {
      rects.set(placed.id, placed.rect);
    }
  }
  return rects;
}

// 拖动中只改 DOM 的 transform；被挤开的卡写进拖动状态，由它们自己带过渡挪过去
class CardMoveSession {
  target: MoveTarget | undefined;
  private pointer: { x: number; y: number };
  private readonly start: { x: number; y: number; scrollLeft: number };
  private readonly origin: PixelRect;
  private readonly others: PlacedCard[];
  private readonly isSpaceScrolled: boolean;
  /** 画布区在屏幕上的位置和标题栏高度：拖动中不会变，按下时量一次 */
  private readonly screen: { areaOrigin: { left: number; top: number }; headerHeight: number };
  private stopAutoScroll = (): void => undefined;
  private readonly context: MoveContext;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    this.pointer = { x: down.clientX, y: down.clientY };
    this.start = { x: down.clientX, y: down.clientY, scrollLeft: context.space.scrollLeft };
    this.origin = rectToPixels(context.card.rect, context.environment.metrics);
    this.others = cardsBesides(context.environment.canvas.getState().cards, context.card);
    this.isSpaceScrolled = context.card.status === 'normal';
    this.screen = screenOf(context);
  }

  begin(): void {
    const { card, space, dragStore } = this.context;
    dragStore.getState().update({ liftedCardId: card.id, isGridVisible: true });
    if (this.isSpaceScrolled) {
      this.stopAutoScroll = startEdgeAutoScroll(
        space,
        () => this.pointer.x,
        () => this.update(),
      );
    }
  }

  moveTo(clientX: number, clientY: number): void {
    this.pointer = { x: clientX, y: clientY };
    this.update();
  }

  /** 停下自动滚动；DOM 和拖动状态留着，等命令落地或取消时再收。 */
  stop(): void {
    this.stopAutoScroll();
  }

  /** 把卡放回拖之前的样子。 */
  restore(): void {
    this.context.element.style.transform = '';
    placeCardElement(this.context.element, this.origin);
  }

  /** 把这次拖动写进模型；什么都没变时返回 `undefined`。 */
  commit(): Promise<unknown> | undefined {
    const { card, element, environment } = this.context;
    if (this.target === undefined || isSameRectTarget(this.target, card.rect)) {
      this.restore();
      return undefined;
    }
    if (this.target.kind === 'merge') {
      this.restore();
      return environment.canvas.dispatch('mergeCards', {
        sourceCardId: card.id,
        targetCardId: this.target.cardId,
        viewCol: environment.currentViewCol(),
      });
    }
    // 先把卡摆到落点再发命令：React 随后画出来的位置跟眼前一样，中间不会闪回原处
    element.style.transform = '';
    placeCardElement(element, rectToPixels(this.target.rect, environment.metrics));
    settleCardElement(element);
    return environment.canvas.dispatch('moveCard', { cardId: card.id, rect: this.target.rect });
  }

  private update(): void {
    const { card, element, space, dragStore } = this.context;
    const scrolled = this.isSpaceScrolled ? space.scrollLeft - this.start.scrollLeft : 0;
    const dx = this.pointer.x - this.start.x + scrolled;
    const dy = this.pointer.y - this.start.y;
    element.style.transform = `translate(${dx}px, ${dy}px)`;
    const mergeCardId = mergeTargetAt({
      pointer: this.pointer,
      cards: this.context.environment.canvas.getState().cards,
      viewport: {
        metrics: this.context.environment.metrics,
        areaSize: this.context.environment.areaSize,
        viewCol: this.context.environment.currentViewCol(),
      },
      areaOrigin: this.screen.areaOrigin,
      headerHeight: this.screen.headerHeight,
      exceptCardId: card.id,
    });
    if (mergeCardId !== undefined) {
      this.target = { kind: 'merge', cardId: mergeCardId };
      dragStore.getState().update({
        mergeTargetCardId: mergeCardId,
        preview: null,
        pushedRects: NO_PUSHED_RECTS,
      });
      return;
    }
    const rect = this.desiredRect(dx, dy);
    this.target = { kind: 'rect', rect };
    const pushed = pushAside({ id: card.id, rect }, this.others);
    dragStore.getState().update({
      mergeTargetCardId: null,
      preview: { rect, layer: card.status },
      pushedRects: pushedRectsOf(pushed, card.id),
    });
  }

  private desiredRect(dx: number, dy: number): GridRect {
    const { card, environment } = this.context;
    const cell = cellNearestToCardCorner(
      this.origin.left + dx,
      this.origin.top + dy,
      environment.metrics,
    );
    return {
      col: Math.max(0, cell.col),
      row: Math.min(Math.max(0, cell.row), GRID_ROWS - card.rect.h),
      w: card.rect.w,
      h: card.rect.h,
    };
  }
}

function isSameRectTarget(target: MoveTarget, rect: GridRect): boolean {
  return target.kind === 'rect' && isSameGridRect(target.rect, rect);
}

function useGridMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = closestCardElement(event.currentTarget);
      const space =
        card.status === 'pinned' ? environment.areaRef.current : environment.viewportRef.current;
      if (!isOnGrid(card) || element === null || space === null) {
        return;
      }
      const session = new CardMoveSession({ card, element, space, environment, dragStore }, event);
      const settle = (): void => dragStore.getState().reset();
      beginPointerDrag(event, {
        start: () => session.begin(),
        move: (moveEvent) => session.moveTo(moveEvent.clientX, moveEvent.clientY),
        drop: () => {
          session.stop();
          const command = session.commit();
          if (command === undefined) {
            settle();
            return;
          }
          // 被挤开的卡留在预览位置，等命令落地（位置已经一样）再收，中间不会跳一下
          actions.run(
            command
              .catch((error: unknown) => {
                session.restore();
                throw error;
              })
              .finally(settle),
          );
        },
        cancel: () => {
          session.stop();
          session.restore();
          settle();
        },
      });
    },
    [card, actions, environment, dragStore],
  );
}

/** 拖标题栏移动卡片：普通卡和固定卡吸附到格子并挤开压住的卡，悬浮的卡拖到哪就在哪。 */
export function useCardMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const moveOnGrid = useGridMove(card, actions);
  const moveFloating = useFloatMove(card, actions);
  return isOnGrid(card) ? moveOnGrid : moveFloating;
}
