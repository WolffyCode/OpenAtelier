import {
  BLANK_CARD_SIZE,
  detachedTabRect,
  isOnGrid,
  rectsOfStatus,
  type CanvasHandle,
  type CardState,
  type GridRect,
  type TabDestination,
  type TabState,
} from '@openatelier/client-core';
import { MIN_CARD_SIZE, type GridSize } from '@openatelier/sdk';
import { useDisplayText, useText } from '@openatelier/ui';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import { cellAtPoint } from '../canvas/grid-geometry.ts';
import { messages } from '../messages.ts';
import { useUi } from '../ui-store.ts';
import { useWorkbench } from '../workbench-context.ts';
import { cardHeaderAt, isOverEmptyCanvas, tabStripAt } from './drop-targets.ts';
import { beginPointerDrag } from './pointer-drag.ts';

type TabTarget =
  | { readonly kind: 'reorder'; readonly insertIndex: number }
  | { readonly kind: 'merge'; readonly cardId: CardState['id'] }
  | { readonly kind: 'detach'; readonly rect: GridRect | undefined };

interface TabDragContext {
  readonly card: CardState;
  readonly tab: TabState;
  readonly environment: CanvasEnvironment;
  readonly preferredSize: { readonly w: number; readonly h: number };
}

interface Point {
  readonly x: number;
  readonly y: number;
}

function detachTarget(context: TabDragContext, pointer: Point): TabTarget {
  const { card, environment } = context;
  const viewport = environment.viewportRef.current;
  const bounds = viewport?.getBoundingClientRect();
  const cell = cellAtPoint(
    pointer.x - (bounds?.left ?? 0) + (viewport?.scrollLeft ?? 0),
    pointer.y - (bounds?.top ?? 0),
    environment.metrics,
  );
  // 卡里只有这一个页签时，拖出来后原卡就没了，它占的地方可以用
  const remainingCards = environment.canvas
    .getState()
    .cards.filter((each) => card.tabs.length > 1 || each.id !== card.id);
  const rect = detachedTabRect({
    cell,
    preferred: context.preferredSize,
    others: rectsOfStatus(remainingCards, 'normal'),
  });
  return { kind: 'detach', rect };
}

function findTarget(context: TabDragContext, pointer: Point): TabTarget | undefined {
  const strip = tabStripAt(pointer.x, pointer.y);
  if (strip?.cardId === context.card.id) {
    return { kind: 'reorder', insertIndex: strip.index };
  }
  const headerCardId = strip?.cardId ?? cardHeaderAt(pointer.x, pointer.y);
  if (headerCardId !== undefined && headerCardId !== context.card.id) {
    return { kind: 'merge', cardId: headerCardId };
  }
  const viewport = context.environment.viewportRef.current;
  if (viewport !== null && isOverEmptyCanvas(pointer.x, pointer.y, viewport)) {
    return detachTarget(context, pointer);
  }
  return undefined;
}

function showTarget(
  store: DragState,
  context: TabDragContext,
  target: TabTarget | undefined,
): void {
  const insertion =
    target?.kind === 'reorder' ? { cardId: context.card.id, index: target.insertIndex } : null;
  const detachedRect = target?.kind === 'detach' ? target.rect : undefined;
  store.update({
    tabInsertion: insertion,
    mergeTargetCardId: target?.kind === 'merge' ? target.cardId : null,
    preview: detachedRect === undefined ? null : { rect: detachedRect, layer: 'normal' },
  });
}

/** 松手的地方对应哪条 moveTab 的去向；放不下返回 `blocked`，没有目标返回 `undefined`。 */
function destinationOf(
  context: TabDragContext,
  target: TabTarget | undefined,
): TabDestination | 'blocked' | undefined {
  const { card, tab } = context;
  if (target === undefined) {
    return undefined;
  }
  if (target.kind === 'merge') {
    return { kind: 'card', cardId: target.cardId };
  }
  if (target.kind === 'detach') {
    return target.rect === undefined ? 'blocked' : { kind: 'new-card', rect: target.rect };
  }
  const currentIndex = card.tabs.findIndex((each) => each.id === tab.id);
  // 插入位置按挪走之前的顺序算，moveTab 要的是挪走之后的位置
  const index = target.insertIndex > currentIndex ? target.insertIndex - 1 : target.insertIndex;
  return { kind: 'card', cardId: card.id, index };
}

function dropTab(
  context: TabDragContext,
  target: TabTarget | undefined,
  effects: {
    readonly canvas: CanvasHandle;
    readonly actions: CardActions;
    readonly onBlocked: () => void;
  },
): void {
  const destination = destinationOf(context, target);
  if (destination === 'blocked') {
    effects.onBlocked();
    return;
  }
  if (destination !== undefined) {
    effects.actions.run(
      effects.canvas.dispatch('moveTab', {
        tabId: context.tab.id,
        to: destination,
        viewCol: context.environment.currentViewCol(),
      }),
    );
  }
}

// 页签那种卡片类型没登记时，新卡就按原来那张卡的大小来；悬浮的卡不占格子，用最小尺寸
function sizeOfCard(card: CardState): GridSize {
  return isOnGrid(card) ? { w: card.rect.w, h: card.rect.h } : MIN_CARD_SIZE;
}

/** 拖页签：在自己标题栏里调顺序、拖到别的卡的标题栏合并、拖到空白处变成新卡。 */
export function useTabDrag(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>, tab: TabState) => void {
  const environment = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const dragStore = useDragStore();
  const text = useText(messages);
  const display = useDisplayText();
  const showToast = useUi((state) => state.showToast);
  return useCallback(
    (event: PointerEvent<HTMLElement>, tab: TabState) => {
      const preferredSize =
        tab.kind === 'blank'
          ? BLANK_CARD_SIZE
          : (runtime.cardTypes.findByComponent(tab.component)?.defaultSize ?? sizeOfCard(card));
      const context: TabDragContext = { card, tab, environment, preferredSize };
      const label = display(readTabDisplay(runtime, tab, currentTabState(runtime, tab)).title);
      const effects = {
        canvas: environment.canvas,
        actions,
        onBlocked: () => showToast(text.tabBlocked, 'warn'),
      };
      let target: TabTarget | undefined;
      beginPointerDrag(event, {
        start: (startEvent) => {
          dragStore.getState().update({
            liftedTabId: tab.id,
            ghost: { x: startEvent.clientX, y: startEvent.clientY, label },
          });
        },
        move: (moveEvent) => {
          const pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
          target = findTarget(context, pointer);
          dragStore.getState().update({ ghost: { ...pointer, label } });
          showTarget(dragStore.getState(), context, target);
        },
        drop: () => {
          dragStore.getState().reset();
          dropTab(context, target, effects);
        },
        cancel: () => dragStore.getState().reset(),
      });
    },
    [card, actions, environment, runtime, dragStore, text, display, showToast],
  );
}
