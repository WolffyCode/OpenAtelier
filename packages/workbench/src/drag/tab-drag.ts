import {
  BLANK_CARD_SIZE,
  cardsBesides,
  createCardId,
  insertIntoRow,
  isOnGrid,
  nearestFreeRect,
  type CanvasHandle,
  type CardState,
  type DropZone,
  type GridRect,
  type InsertSide,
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
import { MergeDwell } from './merge-dwell.ts';
import { beginPointerDrag } from './pointer-drag.ts';

/**
 * 松手时页签去哪：自己的卡里调顺序；并进别的卡（标题栏上按页签中线插到第几个，别处排到最后）；
 * 变成新卡插进一排；变成新卡落在空白处（放得下的那一块）。
 */
type TabTarget =
  | { readonly kind: 'reorder'; readonly insertIndex: number }
  | { readonly kind: 'merge'; readonly cardId: CardId; readonly insertIndex?: number | undefined }
  | {
      readonly kind: 'insert';
      readonly targetCardId: CardId;
      readonly side: InsertSide;
      readonly rect: GridRect;
    }
  | { readonly kind: 'detach'; readonly rect: GridRect; readonly isBlocked: boolean };

interface TabDragContext {
  readonly card: CardState;
  readonly tab: TabState;
  readonly environment: CanvasEnvironment;
  readonly preferredSize: GridSize;
  /** 拖起来那一刻画布上的卡；卡里只有这一个页签时不含它（拖出去它就没了）。 */
  readonly cards: readonly CardState[];
  /** 拖出来的新卡在预览里用的 id：它还没建出来，只用来把自己从要让位的卡里排除。 */
  readonly newCardId: CardId;
  readonly zoneAt: (clientX: number, clientY: number) => DropZone;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** 空白处的落点压到别的卡时，往四周最多找这么多格。 */
const FREE_REACH = 2;

/** 新卡左上角落在指针那一格；行不越出画布。 */
function cellRectAt(context: TabDragContext, pointer: Point): GridRect {
  const { environment, preferredSize } = context;
  const viewport = environment.viewportRef.current;
  const bounds = viewport?.getBoundingClientRect();
  const cell = cellAtPoint(
    pointer.x - (bounds?.left ?? 0) + (viewport?.scrollLeft ?? 0),
    pointer.y - (bounds?.top ?? 0),
    environment.metrics,
  );
  const h = Math.min(preferredSize.h, GRID_ROWS);
  return { col: cell.col, row: Math.min(cell.row, GRID_ROWS - h), w: preferredSize.w, h };
}

/** 新卡要跟谁比：画布上的普通卡，不含还没建出来的新卡。 */
function normalCardsBesidesNewCard(context: TabDragContext): ReturnType<typeof cardsBesides> {
  return cardsBesides(context.cards, { id: context.newCardId, status: 'normal' });
}

// 原卡里只剩这一个页签、原卡又是普通卡时，拖出去它就没了，它在那一排里空出来的位置照样补
function vacatedRect(context: TabDragContext): GridRect | undefined {
  const { card } = context;
  const isSourceGone = card.tabs.length === 1 && isOnGrid(card) && card.status === 'normal';
  return isSourceGone ? card.rect : undefined;
}

/** 新卡插进目标卡那一排后，新卡和要让位的卡各在哪（预览和松手后的命令同一套）。 */
function insertedRow(
  context: TabDragContext,
  insertion: { readonly targetCardId: CardId; readonly side: InsertSide },
): ReturnType<typeof insertIntoRow> {
  return insertIntoRow({
    others: normalCardsBesidesNewCard(context),
    dragged: { id: context.newCardId, size: context.preferredSize, origin: vacatedRect(context) },
    targetId: insertion.targetCardId,
    side: insertion.side,
  });
}

function detachTarget(context: TabDragContext, pointer: Point): TabTarget {
  const desired = cellRectAt(context, pointer);
  const free = nearestFreeRect({
    desired,
    others: normalCardsBesidesNewCard(context).map((placed) => placed.rect),
    reach: FREE_REACH,
    rightLimit: Infinity,
  });
  return { kind: 'detach', rect: free ?? desired, isBlocked: free === undefined };
}

/** 指针在一张卡上时页签去哪：自己的卡只在标题栏上调顺序；别的卡按区合并或插进去。 */
function targetOnCard(
  context: TabDragContext,
  zone: Extract<DropZone, { cardId: CardId }>,
  pointer: Point,
): TabTarget | undefined {
  const target = context.cards.find((each) => each.id === zone.cardId);
  if (target === undefined) {
    return undefined;
  }
  const insertIndex = zone.isOnHeader
    ? tabInsertIndex(target, pointer.x, context.environment)
    : undefined;
  if (target.id === context.card.id) {
    return insertIndex === undefined ? undefined : { kind: 'reorder', insertIndex };
  }
  if (zone.kind === 'merge') {
    return { kind: 'merge', cardId: target.id, insertIndex };
  }
  const rect = insertedRow(context, { targetCardId: zone.cardId, side: zone.side })?.[0]?.rect;
  return rect === undefined
    ? undefined
    : { kind: 'insert', targetCardId: zone.cardId, side: zone.side, rect };
}

function findTarget(context: TabDragContext, pointer: Point): TabTarget | undefined {
  const zone = context.zoneAt(pointer.x, pointer.y);
  if (zone.kind === 'outside') {
    return undefined;
  }
  return zone.kind === 'empty'
    ? detachTarget(context, pointer)
    : targetOnCard(context, zone, pointer);
}

/** 预览的依据：没变就不再更新拖动状态，指针在同一格里挪动的那几帧什么都不用做。 */
function previewKeyOf(target: TabTarget | undefined): string {
  if (target === undefined) {
    return '';
  }
  if (target.kind === 'insert' || target.kind === 'detach') {
    return `${target.kind}:${String(target.rect.col)}:${String(target.rect.row)}`;
  }
  const cardId = target.kind === 'merge' ? target.cardId : 'own';
  return `${target.kind}:${cardId}:${String(target.insertIndex)}`;
}

function showTarget(
  store: DragState,
  context: TabDragContext,
  target: TabTarget | undefined,
): void {
  if (target?.kind === 'insert') {
    const placed = insertedRow(context, target);
    store.update({
      tabInsertion: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: false },
      pushedRects:
        placed === undefined ? NO_PUSHED_RECTS : pushedRectsOf(placed, context.newCardId),
    });
    return;
  }
  if (target?.kind === 'detach') {
    store.update({
      tabInsertion: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: target.isBlocked },
      pushedRects: NO_PUSHED_RECTS,
    });
    return;
  }
  const insertionCardId = target?.kind === 'merge' ? target.cardId : context.card.id;
  const index = target?.insertIndex;
  store.update({
    tabInsertion: index === undefined ? null : { cardId: insertionCardId, index },
    preview: null,
    pushedRects: NO_PUSHED_RECTS,
  });
}

/** 松手的地方对应哪条 moveTab 的去向；没有目标、合并没停够、放不下时返回 `undefined`。 */
function destinationOf(
  context: TabDragContext,
  target: TabTarget | undefined,
  readyCardId: CardId | null,
): TabDestination | undefined {
  const { card, tab } = context;
  if (target === undefined) {
    return undefined;
  }
  if (target.kind === 'merge') {
    return target.cardId === readyCardId
      ? { kind: 'card', cardId: target.cardId, index: target.insertIndex }
      : undefined;
  }
  if (target.kind === 'insert') {
    const { targetCardId, side } = target;
    return { kind: 'insert', targetCardId, side, size: context.preferredSize };
  }
  if (target.kind === 'detach') {
    return target.isBlocked ? undefined : { kind: 'new-card', rect: target.rect };
  }
  const currentIndex = card.tabs.findIndex((each) => each.id === tab.id);
  // 插入位置按挪走之前的顺序算，moveTab 要的是挪走之后的位置
  const index = target.insertIndex > currentIndex ? target.insertIndex - 1 : target.insertIndex;
  return { kind: 'card', cardId: card.id, index };
}

function dropTab(
  context: TabDragContext,
  destination: TabDestination | undefined,
  effects: {
    readonly canvas: CanvasHandle;
    readonly actions: CardActions;
    readonly settle: () => void;
  },
): void {
  if (destination === undefined) {
    effects.settle();
    return;
  }
  // 让位的卡留在预览位置，等命令落地（位置已经一样）再收，中间不会跳一下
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

/** 拖起来那一刻的样子：卡里只有这一个页签时原卡不算在里面（拖出去它就没了），判区按普通层算（拖出来的新卡是普通卡）。 */
function tabDragContextOf(
  start: Pick<TabDragContext, 'card' | 'tab' | 'environment' | 'preferredSize'>,
): TabDragContext {
  const { card, environment } = start;
  const isLastTab = card.tabs.length === 1;
  const cards = environment.canvas
    .getState()
    .cards.filter((each) => !isLastTab || each.id !== card.id);
  return {
    ...start,
    cards,
    newCardId: createCardId(),
    zoneAt: startZoneTracking(environment, { layer: 'normal', cards }),
  };
}

/**
 * 拖页签，跟拖整张卡同一套规则：在自己标题栏里调顺序；拖到别的卡的合并区停一下并进去；
 * 拖到普通卡的远端变成新卡插在那里；拖到空白处变成新卡落在放得下的地方。
 */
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
      const context = tabDragContextOf({ card, tab, environment, preferredSize });
      const label = display(readTabDisplay(runtime, tab, currentTabState(runtime, tab)).title);
      const dwell = new MergeDwell((mergeTarget) => dragStore.getState().update({ mergeTarget }));
      const settle = (): void => {
        dwell.stop();
        dragStore.getState().reset();
      };
      let target: TabTarget | undefined;
      let previewKey = '';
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
          dwell.track(target?.kind === 'merge' ? target.cardId : null);
          dragStore.getState().update({ ghost: { ...pointer, label } });
          const key = previewKeyOf(target);
          if (key !== previewKey) {
            previewKey = key;
            showTarget(dragStore.getState(), context, target);
          }
        },
        drop: () => {
          const destination = destinationOf(context, target, dwell.readyCardId);
          dwell.stop();
          dragStore.getState().update({ liftedTabId: null, ghost: null, tabInsertion: null });
          dropTab(context, destination, { canvas: environment.canvas, actions, settle });
        },
        cancel: settle,
      });
    },
    [card, actions, environment, runtime, dragStore, display],
  );
}
