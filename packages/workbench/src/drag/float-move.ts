import { isOnGrid, type CardState } from '@openatelier/client-core';
import type { CardId } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import type { FloatCard } from '../canvas/card-layers.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import {
  boxOfPixels,
  isSamePixelRect,
  pixelsOfBox,
  type AreaSize,
  type PixelRect,
} from '../canvas/grid-geometry.ts';
import { closestCardElement, placeCardElement, settleCardElement } from './card-element.ts';
import { startZoneTracking } from './drop-targets.ts';
import { MergeDwell } from './merge-dwell.ts';
import { beginPointerDrag } from './pointer-drag.ts';

/** 挪动一张悬浮的卡要用到的东西。 */
interface FloatMoveRun {
  readonly element: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly actions: CardActions;
  readonly drag: DragState;
}

/** 跟着指针走：位置按像素算，不吸附格子，只保证整张卡不跑出画布区。 */
function movedPixels(
  origin: PixelRect,
  delta: { readonly x: number; readonly y: number },
  area: AreaSize,
): PixelRect {
  return {
    ...origin,
    left: Math.min(Math.max(0, origin.left + delta.x), area.width - origin.width),
    top: Math.min(Math.max(0, origin.top + delta.y), area.height - origin.height),
  };
}

// 停够了合并：卡留在松手的地方，命令落地后它就没了；被拒时摆回原处
function mergeInto(card: FloatCard, targetCardId: CardId, run: FloatMoveRun): void {
  const { element, environment, actions } = run;
  const origin = pixelsOfBox(card.box, environment.areaSize);
  actions.run(
    environment.canvas
      .dispatch('mergeCards', {
        sourceCardId: card.id,
        targetCardId,
        viewCol: environment.currentViewCol(),
      })
      .catch((error: unknown) => {
        placeCardElement(element, origin);
        throw error;
      }),
  );
}

function startFloatMove(
  event: PointerEvent<HTMLElement>,
  card: FloatCard,
  run: FloatMoveRun,
): void {
  const { element, environment, actions, drag } = run;
  const origin = pixelsOfBox(card.box, environment.areaSize);
  const start = { x: event.clientX, y: event.clientY };
  const zoneAt = startZoneTracking(environment, {
    layer: card.status,
    cards: environment.canvas.getState().cards.filter((each) => each.id !== card.id),
  });
  let pixels = origin;
  const dwell = new MergeDwell((mergeTarget) => drag.update({ mergeTarget }));
  const settle = (): void => {
    dwell.stop();
    drag.update({ liftedCardId: null, isGridVisible: false, mergeTarget: null });
  };
  const restore = (): void => {
    settle();
    placeCardElement(element, origin);
  };
  beginPointerDrag(event, {
    start: () => drag.update({ liftedCardId: card.id, isGridVisible: true }),
    move: (moveEvent) => {
      const delta = { x: moveEvent.clientX - start.x, y: moveEvent.clientY - start.y };
      pixels = movedPixels(origin, delta, environment.areaSize);
      placeCardElement(element, pixels);
      const zone = zoneAt(moveEvent.clientX, moveEvent.clientY);
      dwell.track(zone.kind === 'merge' ? zone.cardId : null);
    },
    drop: () => {
      const mergeTargetCardId = dwell.readyCardId;
      settle();
      if (mergeTargetCardId !== null) {
        mergeInto(card, mergeTargetCardId, run);
        return;
      }
      if (isSamePixelRect(pixels, origin)) {
        placeCardElement(element, origin);
        return;
      }
      settleCardElement(element);
      const box = boxOfPixels(pixels, environment.areaSize);
      const moving = environment.canvas.dispatch('floatCard', { cardId: card.id, box });
      // 命令被拒时 React 的位置没变、不会重画，要自己把 DOM 改回去
      actions.run(
        moving.catch((error: unknown) => {
          placeCardElement(element, origin);
          throw error;
        }),
      );
    },
    cancel: restore,
  });
}

/** 拖标题栏挪动一张悬浮的卡：拖到哪就在哪，松手把它在画布区里占的比例写进模型。 */
export function useFloatMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const environment = useCanvasEnvironment();
  const dragStore = useDragStore();
  return useCallback(
    (event: PointerEvent<HTMLElement>) => {
      const element = closestCardElement(event.currentTarget);
      if (isOnGrid(card) || element === null) {
        return;
      }
      startFloatMove(event, card, {
        element,
        environment,
        actions,
        drag: dragStore.getState(),
      });
    },
    [card, actions, environment, dragStore],
  );
}
