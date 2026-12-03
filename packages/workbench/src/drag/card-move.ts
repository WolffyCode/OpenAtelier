import {
  rectsBesides,
  snapMovedCard,
  type CardState,
  type GridRect,
} from '@openatelier/client-core';
import { GRID_ROWS } from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import { cellNearestToCardCorner, rectToPixels } from '../canvas/grid-geometry.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { startEdgeAutoScroll } from './auto-scroll.ts';
import { cardHeaderAt } from './drop-targets.ts';
import { beginPointerDrag } from './pointer-drag.ts';

type MoveTarget =
  | { readonly kind: 'merge'; readonly cardId: CardState['id'] }
  | { readonly kind: 'rect'; readonly rect: GridRect; readonly isValid: boolean };

/** 一次拖动卡片要用到的东西。 */
interface MoveContext {
  readonly card: CardState;
  readonly element: HTMLElement;
  readonly viewport: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly dragStore: StoreApi<DragState>;
}

function isSameRect(first: GridRect, second: GridRect): boolean {
  return (
    first.col === second.col &&
    first.row === second.row &&
    first.w === second.w &&
    first.h === second.h
  );
}

// 拖动中只改 DOM 的 transform；落点（吸附到空位，或者并进别的卡）写进拖动状态给预览框画
class CardMoveSession {
  target: MoveTarget | undefined;
  private pointer: { x: number; y: number };
  private readonly start: { x: number; y: number; scrollLeft: number };
  private readonly origin: ReturnType<typeof rectToPixels>;
  private readonly others: GridRect[];
  private stopAutoScroll = (): void => undefined;
  private readonly context: MoveContext;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    this.pointer = { x: down.clientX, y: down.clientY };
    this.start = { x: down.clientX, y: down.clientY, scrollLeft: context.viewport.scrollLeft };
    this.origin = rectToPixels(context.card.rect, context.environment.metrics);
    this.others = rectsBesides(context.environment.canvas.getState().cards, context.card);
  }

  begin(): void {
    this.context.dragStore.getState().update({ liftedCardId: this.context.card.id });
    this.stopAutoScroll = startEdgeAutoScroll(
      this.context.viewport,
      () => this.pointer.x,
      () => this.update(),
    );
  }

  moveTo(clientX: number, clientY: number): void {
    this.pointer = { x: clientX, y: clientY };
    this.update();
  }

  finish(): void {
    this.stopAutoScroll();
    this.context.element.style.transform = '';
    this.context.dragStore.getState().reset();
  }

  private update(): void {
    const { card, element, viewport, environment, dragStore } = this.context;
    const dx = this.pointer.x - this.start.x + viewport.scrollLeft - this.start.scrollLeft;
    const dy = this.pointer.y - this.start.y;
    element.style.transform = `translate(${dx}px, ${dy}px)`;
    const mergeCardId = cardHeaderAt(this.pointer.x, this.pointer.y);
    if (mergeCardId !== undefined && mergeCardId !== card.id) {
      this.target = { kind: 'merge', cardId: mergeCardId };
      dragStore.getState().update({ mergeTargetCardId: mergeCardId, preview: null });
      return;
    }
    const cell = cellNearestToCardCorner(
      this.origin.left + dx,
      this.origin.top + dy,
      environment.metrics,
    );
    const desired = {
      col: Math.max(0, cell.col),
      row: Math.min(Math.max(0, cell.row), GRID_ROWS - card.rect.h),
      w: card.rect.w,
      h: card.rect.h,
    };
    const snapped = snapMovedCard({ desired, others: this.others });
    this.target = { kind: 'rect', rect: snapped ?? desired, isValid: snapped !== undefined };
    dragStore.getState().update({
      mergeTargetCardId: null,
      preview: { rect: this.target.rect, isPinnedZone: false, isValid: this.target.isValid },
    });
  }
}

/** 拖标题栏移动卡片：松手才发一条命令（移动，或者整张卡并进别的卡）。 */
export function useCardMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  const text = useText(messages);
  const showToast = useUi((state) => state.showToast);
  const drop = useCallback(
    (target: MoveTarget | undefined) => {
      if (target?.kind === 'merge') {
        actions.run(
          environment.canvas.dispatch('mergeCards', {
            sourceCardId: card.id,
            targetCardId: target.cardId,
            viewCol: environment.currentViewCol(),
          }),
        );
      } else if (target === undefined || !target.isValid) {
        showToast(text.cardBlocked, 'warn');
      } else if (!isSameRect(target.rect, card.rect)) {
        actions.run(
          environment.canvas.dispatch('moveCard', { cardId: card.id, rect: target.rect }),
        );
      }
    },
    [card, actions, environment, text, showToast],
  );
  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = event.currentTarget.closest<HTMLElement>('[data-card-id]');
      const viewport = environment.viewportRef.current;
      if (element === null || viewport === null) {
        return;
      }
      const session = new CardMoveSession(
        { card, element, viewport, environment, dragStore },
        event,
      );
      beginPointerDrag(event, {
        start: () => session.begin(),
        move: (moveEvent) => session.moveTo(moveEvent.clientX, moveEvent.clientY),
        drop: () => {
          session.finish();
          drop(session.target);
        },
        cancel: () => session.finish(),
      });
    },
    [card, environment, dragStore, drop],
  );
}
