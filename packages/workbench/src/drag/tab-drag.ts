import {
  BLANK_CARD_SIZE,
  cardsBesides,
  createCardId,
  insertBeside,
  isOnGrid,
  isSameGridRect,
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
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { NO_PUSHED_RECTS, useDragStore, type DragState } from '../canvas/drag-store.ts';
import { cellAtPoint } from '../canvas/grid-geometry.ts';
import { useWorkbench } from '../workbench-context.ts';
import { liftedCards, startZoneTracking, tabInsertIndex } from './drop-targets.ts';
import { MergeDwell } from './merge-dwell.ts';
import { beginPointerDrag } from './pointer-drag.ts';
import { ZoneSettle } from './zone-settle.ts';

/**
 * 松手时页签去哪：自己的卡里调顺序；并进别的卡（标题栏上按页签中线插到第几个，别处排到最后）；
 * 变成新卡插到一张卡的缝里；变成新卡落在空白处（放得下的那一块）。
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
  /**
   * 拖起来那一刻画布上的卡；卡里只有这一个页签时不含它（拖出去它就没了），它那一排紧挨着的卡按补上空位的位置。
   */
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

/** 新卡插到目标卡的缝里后，新卡和要让位的卡各在哪（预览和松手后的命令同一套）。 */
function insertedBeside(
  context: TabDragContext,
  insertion: { readonly targetCardId: CardId; readonly side: InsertSide },
): ReturnType<typeof insertBeside> {
  return insertBeside({
    others: normalCardsBesidesNewCard(context),
    dragged: { id: context.newCardId, size: context.preferredSize },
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
  const rect = insertedBeside(context, { targetCardId: zone.cardId, side: zone.side })?.[0]?.rect;
  return rect === undefined
    ? undefined
    : { kind: 'insert', targetCardId: zone.cardId, side: zone.side, rect };
}

function findTarget(
  context: TabDragContext,
  zone: DropZone | undefined,
  pointer: Point,
): TabTarget | undefined {
  if (zone === undefined || zone.kind === 'outside') {
    return undefined;
  }
  return zone.kind === 'empty' || zone.kind === 'home'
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
  const anchors = {
    cards: normalCardsBesidesNewCard(context),
    draggedSize: context.preferredSize,
    active: null,
  };
  if (target?.kind === 'insert') {
    const placed = insertedBeside(context, target);
    store.update({
      tabInsertion: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: false },
      pushedRects: movedRectsOf(context, placed),
      anchors: { ...anchors, active: { cardId: target.targetCardId, side: target.side } },
    });
    return;
  }
  if (target?.kind === 'detach') {
    store.update({
      tabInsertion: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: target.isBlocked },
      pushedRects: movedRectsOf(context, undefined),
      anchors,
    });
    return;
  }
  const insertionCardId = target?.kind === 'merge' ? target.cardId : context.card.id;
  const index = target?.insertIndex;
  store.update({
    tabInsertion: index === undefined ? null : { cardId: insertionCardId, index },
    preview: null,
    pushedRects: movedRectsOf(context, undefined),
    anchors,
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
    return { kind: 'beside', targetCardId, side, size: context.preferredSize };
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

/**
 * 拖起来那一刻的样子：卡里只有这一个页签时原卡算拿走了（拖出去它就没了，它那一排紧挨着的卡往左补上），
 * 判区按普通层算（拖出来的新卡是普通卡）。
 */
function tabDragContextOf(
  start: Pick<TabDragContext, 'card' | 'tab' | 'environment' | 'preferredSize'>,
): TabDragContext {
  const { card, environment, preferredSize } = start;
  const all = environment.canvas.getState().cards;
  const cards = card.tabs.length === 1 ? liftedCards(all, card) : all;
  return {
    ...start,
    cards,
    newCardId: createCardId(),
    zoneAt: startZoneTracking(environment, { layer: 'normal', cards, draggedSize: preferredSize }),
  };
}

/**
 * 预览里位置跟模型不一样的卡：原卡拿走后补上空位的，加上插进缝里要让位的（`placed` 里除新卡以外的）。
 */
function movedRectsOf(
  context: TabDragContext,
  placed: ReturnType<typeof insertBeside>,
): ReadonlyMap<CardId, GridRect> {
  const before = new Map(
    context.environment.canvas
      .getState()
      .cards.flatMap((each) => (isOnGrid(each) ? [[each.id, each.rect] as const] : [])),
  );
  const finalRects = new Map(
    normalCardsBesidesNewCard(context).map((each) => [each.id, each.rect]),
  );
  for (const each of placed ?? []) {
    if (each.id !== context.newCardId) {
      finalRects.set(each.id, each.rect);
    }
  }
  const moved = new Map<CardId, GridRect>();
  for (const [id, rect] of finalRects) {
    const original = before.get(id);
    if (original === undefined || !isSameGridRect(original, rect)) {
      moved.set(id, rect);
    }
  }
  return moved.size === 0 ? NO_PUSHED_RECTS : moved;
}

/**
 * 一次拖页签：指针每动一下按区算出页签去哪（区停够了才生效；停在自己的卡上只是调顺序，马上生效），
 * 把落点、要让位的卡、锚点、跟着指针的小标签写进拖动状态；松手时给出 moveTab 的去向。
 */
class TabDragSession {
  private target: TabTarget | undefined;
  /** 上一次画预览的依据：没变就不再更新拖动状态。 */
  private previewKey = '';
  private lastPointer: Point | undefined;
  private readonly zoneSettle: ZoneSettle;
  private readonly dwell: MergeDwell;
  private readonly context: TabDragContext;
  private readonly label: string;
  private readonly dragStore: StoreApi<DragState>;

  constructor(
    context: TabDragContext,
    view: { readonly label: string; readonly dragStore: StoreApi<DragState> },
  ) {
    this.context = context;
    this.label = view.label;
    this.dragStore = view.dragStore;
    this.dwell = new MergeDwell((mergeTarget) => view.dragStore.getState().update({ mergeTarget }));
    this.zoneSettle = new ZoneSettle(undefined, () => {
      if (this.lastPointer !== undefined) {
        this.follow(this.lastPointer);
      }
    });
  }

  begin(pointer: Point): void {
    this.dragStore.getState().update({
      liftedTabId: this.context.tab.id,
      ghost: { ...pointer, label: this.label },
    });
  }

  follow(pointer: Point): void {
    const { context } = this;
    this.lastPointer = pointer;
    const pointedZone = context.zoneAt(pointer.x, pointer.y);
    const isOnOwnCard = 'cardId' in pointedZone && pointedZone.cardId === context.card.id;
    const zone = isOnOwnCard
      ? this.zoneSettle.settleNow(pointedZone)
      : this.zoneSettle.offer(pointedZone);
    const target = findTarget(context, zone, pointer);
    this.target = target;
    this.dwell.track(target?.kind === 'merge' ? target.cardId : null);
    this.dragStore.getState().update({
      ghost: { ...pointer, label: this.label },
      mergePointer: target?.kind === 'merge' ? pointer : null,
    });
    const key = previewKeyOf(target);
    if (key !== this.previewKey) {
      this.previewKey = key;
      showTarget(this.dragStore.getState(), context, target);
    }
  }

  /** 松手：收起拖动中的小标签、插入线、锚点（让位的卡留着等命令落地），返回 moveTab 的去向。 */
  finish(): TabDestination | undefined {
    const destination = destinationOf(this.context, this.target, this.dwell.readyCardId);
    this.stop();
    this.dragStore.getState().update({
      liftedTabId: null,
      ghost: null,
      tabInsertion: null,
      mergePointer: null,
      anchors: null,
    });
    return destination;
  }

  /** 停掉区和合并的计时，不再回调。 */
  stop(): void {
    this.zoneSettle.stop();
    this.dwell.stop();
  }
}

/**
 * 拖页签，跟拖整张卡同一套规则（需求 0013）：在自己标题栏里调顺序；拖到别的卡中间停一下并进去；
 * 拖到普通卡的缝上变成新卡插在那里；拖到空白处变成新卡落在放得下的地方。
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
      const session = new TabDragSession(context, { label, dragStore });
      const settle = (): void => {
        session.stop();
        dragStore.getState().reset();
      };
      beginPointerDrag(event, {
        start: (startEvent) => session.begin({ x: startEvent.clientX, y: startEvent.clientY }),
        move: (moveEvent) => session.follow({ x: moveEvent.clientX, y: moveEvent.clientY }),
        drop: () => {
          dropTab(context, session.finish(), { canvas: environment.canvas, actions, settle });
        },
        cancel: settle,
      });
    },
    [card, actions, environment, runtime, dragStore, display],
  );
}
