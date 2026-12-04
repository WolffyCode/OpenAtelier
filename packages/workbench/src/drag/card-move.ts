import {
  isSameGridRect,
  isOnGrid,
  pushWithinLayer,
  VISIBLE_COLS,
  type CardState,
  type DropZone,
  type GridRect,
} from '@openatelier/client-core';
import { GRID_ROWS, type CardId } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import type { GridCard } from '../canvas/card-layers.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import {
  NO_PUSHED_RECTS,
  pushedRectsOf,
  useDragStore,
  type DragState,
} from '../canvas/drag-store.ts';
import { cellNearestToCardCorner, rectToPixels, type PixelRect } from '../canvas/grid-geometry.ts';
import { closestCardElement, placeCardElement, settleCardElement } from './card-element.ts';
import { startEdgeAutoScroll } from './auto-scroll.ts';
import { startZoneTracking } from './drop-targets.ts';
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

const NOTHING_TO_SHOW = {
  mergeTargetCardId: null,
  preview: null,
  pushedRects: NO_PUSHED_RECTS,
} as const;

// 拖动中只改 DOM 的 transform；指针在哪个区决定做什么，被挤开的卡写进拖动状态，由它们自己带过渡挪过去
class CardMoveSession {
  target: MoveTarget | undefined;
  private pointer: { x: number; y: number };
  private readonly start: { x: number; y: number; scrollLeft: number };
  private readonly origin: PixelRect;
  /** 拖起来那一刻的卡：判区、挤占都按它算，不跟着预览跑。 */
  private readonly cards: readonly CardState[];
  private readonly zoneAt: (clientX: number, clientY: number) => DropZone;
  private readonly isSpaceScrolled: boolean;
  private lastPlacement: { readonly rect: GridRect } | undefined;
  private stopAutoScroll = (): void => undefined;
  private readonly context: MoveContext;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    this.pointer = { x: down.clientX, y: down.clientY };
    this.start = { x: down.clientX, y: down.clientY, scrollLeft: context.space.scrollLeft };
    this.origin = rectToPixels(context.card.rect, context.environment.metrics);
    this.cards = context.environment.canvas.getState().cards;
    this.zoneAt = startZoneTracking(context.environment, {
      layer: context.card.status,
      cards: this.cards.filter((each) => each.id !== context.card.id),
    });
    this.isSpaceScrolled = context.card.status === 'normal';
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

  /** 把这次拖动写进模型；什么都没变、落在卡身上或画布外时返回 `undefined`。 */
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
    const { element, space, dragStore } = this.context;
    const scrolled = this.isSpaceScrolled ? space.scrollLeft - this.start.scrollLeft : 0;
    const dx = this.pointer.x - this.start.x + scrolled;
    const dy = this.pointer.y - this.start.y;
    element.style.transform = `translate(${dx}px, ${dy}px)`;
    const zone = this.zoneAt(this.pointer.x, this.pointer.y);
    if (zone.kind === 'header') {
      this.target = { kind: 'merge', cardId: zone.cardId };
      this.lastPlacement = undefined;
      dragStore.getState().update({ ...NOTHING_TO_SHOW, mergeTargetCardId: zone.cardId });
      return;
    }
    const rect = this.placementIn(zone, this.followedRect(dx, dy));
    if (rect === undefined) {
      this.target = undefined;
      this.lastPlacement = undefined;
      dragStore.getState().update(NOTHING_TO_SHOW);
      return;
    }
    this.showPlacement(rect);
  }

  /** 插进缝时占缝的那一列，行跟着卡；落在空白处就是卡吸附到的格子；卡身上、画布外没有落点。 */
  private placementIn(zone: DropZone, followed: GridRect): GridRect | undefined {
    if (zone.kind === 'gap') {
      return { ...followed, col: zone.col };
    }
    return zone.kind === 'empty' ? followed : undefined;
  }

  // 落点没变就不再算挤占：指针在同一格里挪动的那几帧什么都不用做
  private showPlacement(rect: GridRect): void {
    const { card, dragStore } = this.context;
    if (this.lastPlacement !== undefined && isSameGridRect(this.lastPlacement.rect, rect)) {
      return;
    }
    this.lastPlacement = { rect };
    const pushed = pushWithinLayer(this.cards, card, { kind: 'move', rect });
    const isBlocked = pushed === undefined;
    this.target = isBlocked ? undefined : { kind: 'rect', rect };
    dragStore.getState().update({
      mergeTargetCardId: null,
      preview: { rect, layer: card.status, isBlocked },
      pushedRects: isBlocked ? NO_PUSHED_RECTS : pushedRectsOf(pushed, card.id),
    });
  }

  /** 卡跟着指针走到的地方吸附到最近的格子；固定的卡整张不出画布区右边。 */
  private followedRect(dx: number, dy: number): GridRect {
    const { card, environment } = this.context;
    const cell = cellNearestToCardCorner(
      this.origin.left + dx,
      this.origin.top + dy,
      environment.metrics,
    );
    const rightmost = card.status === 'pinned' ? VISIBLE_COLS - card.rect.w : Infinity;
    return {
      col: Math.min(Math.max(0, cell.col), rightmost),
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
