import {
  BLANK_CARD_SIZE,
  createCardId,
  isOnGrid,
  pushWithinLayer,
  type CanvasHandle,
  type CardState,
  type DropZone,
  type GridRect,
  type TabDestination,
  type TabState,
} from '@openatelier/client-core';
import { GRID_ROWS, MIN_CARD_SIZE, type CardId, type GridSize } from '@openatelier/sdk';
import { useDisplayText } from '@openatelier/ui';
import { useCallback, type PointerEvent } from 'react';
import type { CardActions } from '../card/card-actions.ts';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import {
  NO_PUSHED_RECTS,
  pushedRectsOf,
  useDragStore,
  type DragState,
} from '../canvas/drag-store.ts';
import { cellAtPoint } from '../canvas/grid-geometry.ts';
import { useWorkbench } from '../workbench-context.ts';
import { startZoneTracking, tabInsertIndex } from './drop-targets.ts';
import { beginPointerDrag } from './pointer-drag.ts';

/** 松手时页签去哪：自己的卡里调顺序、并进别的卡的第几个、拖出来变成一张新卡。 */
type TabTarget =
  | { readonly kind: 'reorder'; readonly insertIndex: number }
  | { readonly kind: 'merge'; readonly cardId: CardId; readonly insertIndex: number }
  | { readonly kind: 'detach'; readonly rect: GridRect };

interface TabDragContext {
  readonly card: CardState;
  readonly tab: TabState;
  readonly environment: CanvasEnvironment;
  readonly preferredSize: GridSize;
  /** 拖起来那一刻画布上的卡；卡里只有这一个页签时不含它（拖出去它就没了）。 */
  readonly cards: readonly CardState[];
  /** 拖出来的新卡在挤占预览里用的 id：它还没建出来，只用来把自己从被挤开的卡里排除。 */
  readonly newCardId: CardId;
  readonly zoneAt: (clientX: number, clientY: number) => DropZone;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 新卡的位置：插进缝时占缝的那一列，落在空白处时左上角就在指针那一格；行跟着指针、不越出画布。 */
function newCardRect(
  context: TabDragContext,
  pointer: Point,
  gapCol: number | undefined,
): GridRect {
  const { environment, preferredSize } = context;
  const viewport = environment.viewportRef.current;
  const bounds = viewport?.getBoundingClientRect();
  const cell = cellAtPoint(
    pointer.x - (bounds?.left ?? 0) + (viewport?.scrollLeft ?? 0),
    pointer.y - (bounds?.top ?? 0),
    environment.metrics,
  );
  const h = Math.min(preferredSize.h, GRID_ROWS);
  return {
    col: gapCol ?? cell.col,
    row: Math.min(cell.row, GRID_ROWS - h),
    w: preferredSize.w,
    h,
  };
}

function findTarget(context: TabDragContext, pointer: Point): TabTarget | undefined {
  const zone = context.zoneAt(pointer.x, pointer.y);
  if (zone.kind === 'header') {
    const target = context.cards.find((each) => each.id === zone.cardId);
    if (target === undefined) {
      return undefined;
    }
    const insertIndex = tabInsertIndex(target, pointer.x, context.environment);
    return target.id === context.card.id
      ? { kind: 'reorder', insertIndex }
      : { kind: 'merge', cardId: target.id, insertIndex };
  }
  if (zone.kind === 'gap') {
    return { kind: 'detach', rect: newCardRect(context, pointer, zone.col) };
  }
  if (zone.kind === 'empty') {
    return { kind: 'detach', rect: newCardRect(context, pointer, undefined) };
  }
  return undefined;
}

function showTarget(
  store: DragState,
  context: TabDragContext,
  target: TabTarget | undefined,
): void {
  if (target?.kind === 'detach') {
    const newCard = { id: context.newCardId, status: 'normal' as const, rect: target.rect };
    const pushed = pushWithinLayer(context.cards, newCard, { kind: 'move', rect: target.rect });
    store.update({
      tabInsertion: null,
      mergeTargetCardId: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: false },
      pushedRects: pushed === undefined ? NO_PUSHED_RECTS : pushedRectsOf(pushed, newCard.id),
    });
    return;
  }
  const insertionCardId = target?.kind === 'merge' ? target.cardId : context.card.id;
  store.update({
    tabInsertion:
      target === undefined ? null : { cardId: insertionCardId, index: target.insertIndex },
    mergeTargetCardId: target?.kind === 'merge' ? target.cardId : null,
    preview: null,
    pushedRects: NO_PUSHED_RECTS,
  });
}

/** 松手的地方对应哪条 moveTab 的去向；没有目标返回 `undefined`。 */
function destinationOf(
  context: TabDragContext,
  target: TabTarget | undefined,
): TabDestination | undefined {
  const { card, tab } = context;
  if (target === undefined) {
    return undefined;
  }
  if (target.kind === 'merge') {
    return { kind: 'card', cardId: target.cardId, index: target.insertIndex };
  }
  if (target.kind === 'detach') {
    return { kind: 'new-card', rect: target.rect };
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
    readonly settle: () => void;
  },
): void {
  const destination = destinationOf(context, target);
  if (destination === undefined) {
    effects.settle();
    return;
  }
  // 被挤开的卡留在预览位置，等命令落地（位置已经一样）再收，中间不会跳一下
  effects.actions.run(
    effects.canvas
      .dispatch('moveTab', {
        tabId: context.tab.id,
        to: destination,
        viewCol: context.environment.currentViewCol(),
      })
      .finally(effects.settle),
  );
}

// 页签那种卡片类型没登记时，新卡就按原来那张卡的大小来；悬浮的卡不占格子，用最小尺寸
function sizeOfCard(card: CardState): GridSize {
  return isOnGrid(card) ? { w: card.rect.w, h: card.rect.h } : MIN_CARD_SIZE;
}

/** 拖页签：在自己标题栏里调顺序、拖到别的卡的标题栏合并、拖到缝里或空白处变成新卡。 */
export function useTabDrag(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>, tab: TabState) => void {
  const environment = useCanvasEnvironment();
  const { runtime } = useWorkbench();
  const dragStore = useDragStore();
  const display = useDisplayText();
  return useCallback(
    (event: PointerEvent<HTMLElement>, tab: TabState) => {
      const preferredSize =
        tab.kind === 'blank'
          ? BLANK_CARD_SIZE
          : (runtime.cardTypes.findByComponent(tab.component)?.defaultSize ?? sizeOfCard(card));
      const isLastTab = card.tabs.length === 1;
      const cards = environment.canvas
        .getState()
        .cards.filter((each) => !isLastTab || each.id !== card.id);
      const context: TabDragContext = {
        card,
        tab,
        environment,
        preferredSize,
        cards,
        newCardId: createCardId(),
        // 拖页签按普通层判区：拖出来的新卡是普通卡
        zoneAt: startZoneTracking(environment, { layer: 'normal', cards }),
      };
      const label = display(readTabDisplay(runtime, tab, currentTabState(runtime, tab)).title);
      const settle = (): void => dragStore.getState().reset();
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
          dragStore.getState().update({ liftedTabId: null, ghost: null, tabInsertion: null });
          dropTab(context, target, { canvas: environment.canvas, actions, settle });
        },
        cancel: settle,
      });
    },
    [card, actions, environment, runtime, dragStore, display],
  );
}
