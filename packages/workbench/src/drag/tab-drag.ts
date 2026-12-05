import {
  BLANK_CARD_SIZE,
  cardsBesides,
  createCardId,
  isOnGrid,
  nearestFreeRect,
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
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import { currentTabState, readTabDisplay } from '../card/tab-display.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import { useDragStore, type DragState } from '../canvas/drag-store.ts';
import { cellAtPoint } from '../canvas/grid-geometry.ts';
import { useWorkbench } from '../workbench-context.ts';
import { DragLayout, type SeamLanding } from './drag-layout.ts';
import { liftedCards, startZoneTracking, tabInsertIndex, type ZoneView } from './drop-targets.ts';
import { MergeDwell } from './merge-dwell.ts';
import { beginPointerDrag } from './pointer-drag.ts';
import { ZoneSettle, zoneKeyOf } from './zone-settle.ts';

/**
 * 松手时页签去哪：自己的卡里调顺序；并进别的卡（标题栏上按页签中线插到第几个，别处排到最后）；
 * 变成新卡插到一张卡的缝里；变成新卡落在空白处（放得下的那一块）。
 */
type TabTarget =
  | { readonly kind: 'reorder'; readonly insertIndex: number }
  | { readonly kind: 'merge'; readonly cardId: CardId; readonly insertIndex?: number | undefined }
  | {
      readonly kind: 'insert';
      readonly seam: SeamLanding;
      readonly zone: Extract<DropZone, { kind: 'insert' }>;
    }
  | { readonly kind: 'detach'; readonly rect: GridRect; readonly isBlocked: boolean };

interface TabDragContext {
  readonly card: CardState;
  readonly tab: TabState;
  readonly environment: CanvasEnvironment;
  readonly preferredSize: GridSize;
  /**
   * 别的卡的样子：卡里只有这一个页签时原卡算拿走了（拖出去它就没了），松手后它那一排往左补上；
   * 拖动中不预先补（需求 0014）。
   */
  readonly layout: DragLayout;
  /** 拖出来的新卡在预览里用的 id：它还没建出来，只用来把自己从要让位的卡里排除。 */
  readonly newCardId: CardId;
  readonly zoneAt: (clientX: number, clientY: number, view: ZoneView) => DropZone;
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

/** 新卡要跟谁比：眼前画着的普通卡，不含还没建出来的新卡。 */
function normalCardsBesidesNewCard(context: TabDragContext): ReturnType<typeof cardsBesides> {
  return cardsBesides(context.layout.displayed, { id: context.newCardId, status: 'normal' });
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
  const target = context.layout.displayed.find((each) => each.id === zone.cardId);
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
  const seam = context.layout.landingOf(zone);
  return seam === undefined ? undefined : { kind: 'insert', seam, zone };
}

function findTarget(
  context: TabDragContext,
  zone: DropZone | undefined,
  pointer: Point,
): TabTarget | undefined {
  if (zone === undefined || zone.kind === 'outside') {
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
  if (target.kind === 'insert') {
    return `insert:${target.seam.key}`;
  }
  if (target.kind === 'detach') {
    return `detach:${String(target.rect.col)}:${String(target.rect.row)}`;
  }
  const cardId = target.kind === 'merge' ? target.cardId : 'own';
  return `${target.kind}:${cardId}:${String(target.insertIndex)}`;
}

/**
 * 空位跟着页签要去的地方：插到缝里时让出空位（别的卡动到插进去以后的位置）；空白处、画布外收回；
 * 并进一张卡、调顺序时让出来的空位留着，卡不来回挪（需求 0014）。
 */
function followSlot(layout: DragLayout, target: TabTarget | undefined): void {
  if (target?.kind === 'insert') {
    layout.setSlot({ landing: target.seam, zone: target.zone });
    return;
  }
  if (target === undefined || target.kind === 'detach') {
    layout.setSlot(undefined);
  }
}

/** 把页签要去的地方画出来：落点框、要让位的卡、锚点、标题栏里的插入线。 */
function showTarget(
  store: DragState,
  context: TabDragContext,
  target: TabTarget | undefined,
): void {
  const { layout } = context;
  followSlot(layout, target);
  const anchors = {
    cards: normalCardsBesidesNewCard(context),
    draggedSize: context.preferredSize,
    active: null,
  };
  if (target?.kind === 'insert') {
    store.update({
      tabInsertion: null,
      preview: { rect: target.seam.rect, layer: 'normal', isBlocked: false },
      pushedRects: layout.pushedRects(),
      anchors: { ...anchors, active: { cardId: target.zone.cardId, side: target.zone.side } },
    });
    return;
  }
  if (target?.kind === 'detach') {
    store.update({
      tabInsertion: null,
      preview: { rect: target.rect, layer: 'normal', isBlocked: target.isBlocked },
      pushedRects: layout.pushedRects(),
      anchors,
    });
    return;
  }
  const insertionCardId = target?.kind === 'merge' ? target.cardId : context.card.id;
  const index = target?.insertIndex;
  store.update({
    tabInsertion: index === undefined ? null : { cardId: insertionCardId, index },
    preview: null,
    pushedRects: layout.pushedRects(),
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
    const { targetCardId, side } = target.seam;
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
 * 拖起来那一刻的样子：卡里只有这一个页签时原卡算拿走了（拖出去它就没了，松手后它那一排紧挨着的卡往左补上），
 * 判区按普通层算（拖出来的新卡是普通卡）。
 */
function tabDragContextOf(
  start: Pick<TabDragContext, 'card' | 'tab' | 'environment' | 'preferredSize'>,
): TabDragContext {
  const { card, environment, preferredSize } = start;
  const all = environment.canvas.getState().cards;
  const newCardId = createCardId();
  const base = card.tabs.length === 1 ? liftedCards(all, card) : all;
  return {
    ...start,
    layout: new DragLayout({ model: all, base, dragged: { id: newCardId, size: preferredSize } }),
    newCardId,
    zoneAt: startZoneTracking(environment, { layer: 'normal', draggedSize: preferredSize }),
  };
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
    this.zoneSettle = new ZoneSettle(
      undefined,
      () => {
        if (this.lastPointer !== undefined) {
          this.follow(this.lastPointer);
        }
      },
      (zone) => this.keyOf(zone),
    );
  }

  /** 两个区是不是同一个：插入按落点比，挨着的两张卡共用的那道缝是同一个。 */
  private keyOf(zone: DropZone): string {
    if (zone.kind !== 'insert') {
      return zoneKeyOf(zone);
    }
    return `insert:${this.context.layout.landingOf(zone)?.key ?? 'none'}`;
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
    const slot = context.layout.openSlot;
    const pointedZone = context.zoneAt(pointer.x, pointer.y, {
      cards: context.layout.displayed,
      hold: slot === undefined ? undefined : { rect: slot.landing.rect, zone: slot.zone },
    });
    const isOnOwnCard = 'cardId' in pointedZone && pointedZone.cardId === context.card.id;
    const zone = isOnOwnCard
      ? this.zoneSettle.settleNow(pointedZone)
      : this.zoneSettle.offer(pointedZone, pointer);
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
