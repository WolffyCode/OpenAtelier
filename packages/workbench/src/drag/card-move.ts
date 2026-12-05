import {
  cardsBesides,
  insertBeside,
  isOnGrid,
  isSameGridRect,
  nearestFreeRect,
  VISIBLE_COLS,
  type CardState,
  type DropZone,
  type GridRect,
  type InsertSide,
} from '@openatelier/client-core';
import { GRID_ROWS, type CardId } from '@openatelier/sdk';
import { useCallback, type PointerEvent } from 'react';
import type { StoreApi } from 'zustand/vanilla';
import type { CardActions } from '../card/card-actions.ts';
import type { GridCard } from '../canvas/card-layers.ts';
import { useCanvasEnvironment, type CanvasEnvironment } from '../canvas/canvas-environment.ts';
import {
  NO_PUSHED_RECTS,
  useDragStore,
  type DragState,
  type SeamAnchors,
} from '../canvas/drag-store.ts';
import { cellNearestToCardCorner, rectToPixels, type PixelRect } from '../canvas/grid-geometry.ts';
import { closestCardElement, landCardElement, liftCardElement } from './card-element.ts';
import { startEdgeAutoScroll } from './auto-scroll.ts';
import { liftedCards, startZoneTracking } from './drop-targets.ts';
import { useFloatMove } from './float-move.ts';
import { MergeDwell } from './merge-dwell.ts';
import { beginPointerDrag } from './pointer-drag.ts';
import { ZoneSettle } from './zone-settle.ts';

/** 松手时卡落在哪：空白处放得下的一块，或者插到一张卡的缝里后它所在的那一块。 */
type Landing =
  | { readonly kind: 'rect'; readonly rect: GridRect }
  | {
      readonly kind: 'beside';
      readonly rect: GridRect;
      readonly targetCardId: CardId;
      readonly side: InsertSide;
    };

/** 一次拖动卡片要用到的东西。 */
interface MoveContext {
  readonly card: GridCard;
  readonly element: HTMLElement;
  /** 坐标原点：普通卡是滚动容器，固定卡是画布区。 */
  readonly space: HTMLElement;
  readonly environment: CanvasEnvironment;
  readonly dragStore: StoreApi<DragState>;
}

/** 空白处的落点压到别的卡时，往四周最多找这么多格。 */
const FREE_REACH = 2;
const HOME: DropZone = { kind: 'home' };

/** 位置跟模型里不一样的卡：它们按这里的位置画，带着过渡挪过去。 */
function movedRectsOf(
  cards: readonly CardState[],
  placed: ReadonlyMap<CardId, GridRect>,
): ReadonlyMap<CardId, GridRect> {
  const moved = new Map<CardId, GridRect>();
  for (const card of cards) {
    const rect = placed.get(card.id);
    if (rect !== undefined && isOnGrid(card) && !isSameGridRect(rect, card.rect)) {
      moved.set(card.id, rect);
    }
  }
  return moved.size === 0 ? NO_PUSHED_RECTS : moved;
}

// 拖动中只改 DOM 的 transform，卡按像素跟着指针走；指针在哪个区决定做什么（区停够了才生效），
// 落点框、要让位的卡、缝里的锚点写进拖动状态，让位的卡自己带过渡挪过去
class CardMoveSession {
  private pointer: { x: number; y: number };
  private offset = { x: 0, y: 0 };
  private readonly start: { x: number; y: number; scrollLeft: number };
  private readonly origin: PixelRect;
  /** 拖起来那一刻的卡（模型里的位置）。 */
  private readonly cards: readonly CardState[];
  /** 拿走这张卡以后的样子：判区、插入、找空位都按它算，不跟着预览跑。 */
  private readonly lifted: readonly CardState[];
  /** 拿走以后补上空位、位置变了的卡。 */
  private readonly liftedMoves: ReadonlyMap<CardId, GridRect>;
  private readonly zoneAt: (clientX: number, clientY: number) => DropZone;
  private readonly isSpaceScrolled: boolean;
  private readonly settle: ZoneSettle;
  private readonly dwell: MergeDwell;
  private zone: DropZone = HOME;
  private landing: Landing | undefined;
  /** 上一次算预览的依据：没变就不再算，指针在同一格里挪动的那几帧什么都不用做。 */
  private previewKey = '';
  private stopAutoScroll = (): void => undefined;
  private readonly context: MoveContext;

  constructor(context: MoveContext, down: { readonly clientX: number; readonly clientY: number }) {
    this.context = context;
    const { card, environment } = context;
    this.pointer = { x: down.clientX, y: down.clientY };
    this.start = { x: down.clientX, y: down.clientY, scrollLeft: context.space.scrollLeft };
    this.origin = rectToPixels(card.rect, environment.metrics);
    this.cards = environment.canvas.getState().cards;
    this.lifted = liftedCards(this.cards, card);
    this.liftedMoves = movedRectsOf(
      this.cards,
      new Map(cardsBesides(this.lifted, card).map((placed) => [placed.id, placed.rect])),
    );
    this.zoneAt = startZoneTracking(environment, {
      layer: card.status,
      cards: this.lifted,
      draggedSize: { w: card.rect.w, h: card.rect.h },
      home: card.rect,
    });
    this.isSpaceScrolled = card.status === 'normal';
    this.settle = new ZoneSettle(HOME, () => this.update());
    this.dwell = new MergeDwell((mergeTarget) =>
      context.dragStore.getState().update({ mergeTarget }),
    );
  }

  begin(): void {
    const { card, element, space, dragStore } = this.context;
    liftCardElement(element);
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

  /** 停下自动滚动、等区生效和合并计时；DOM 和拖动状态留着，等命令落地或取消时再收。 */
  stop(): void {
    this.stopAutoScroll();
    this.settle.stop();
    this.dwell.stop();
  }

  /** 卡从眼前的位置滑回拖之前的地方。 */
  restore(): void {
    landCardElement(this.context.element, { from: this.visualPixels(), to: this.origin });
  }

  /** 把这次拖动写进模型；没停够的合并、回原处、放不下、画布外返回 `undefined`，卡滑回原处。 */
  commit(): Promise<unknown> | undefined {
    const { card, element, environment } = this.context;
    const { zone } = this;
    const viewCol = environment.currentViewCol();
    if (zone.kind === 'merge' && this.dwell.readyCardId === zone.cardId) {
      // 卡留在松手的地方，命令落地后它就没了
      return environment.canvas.dispatch('dropCard', {
        cardId: card.id,
        to: { kind: 'merge', targetCardId: zone.cardId },
        viewCol,
      });
    }
    const landing = this.landingOnDrop();
    if (landing === undefined) {
      this.restore();
      return undefined;
    }
    // 先让卡从松手的地方滑到落点再发命令：React 随后画出来的位置跟它停下的一样，中间不会闪回原处
    const to = rectToPixels(landing.rect, environment.metrics);
    landCardElement(element, { from: this.visualPixels(), to });
    const drop =
      landing.kind === 'beside'
        ? ({ kind: 'beside', targetCardId: landing.targetCardId, side: landing.side } as const)
        : ({ kind: 'rect', rect: landing.rect } as const);
    return environment.canvas.dispatch('dropCard', { cardId: card.id, to: drop, viewCol });
  }

  /** 松手时卡落在哪：在合并区（没停够）、画布外、放不下、回原处时没有落点。 */
  private landingOnDrop(): Landing | undefined {
    const { zone, landing } = this;
    const isOnTarget = zone.kind === 'insert' || zone.kind === 'empty';
    if (!isOnTarget || landing === undefined) {
      return undefined;
    }
    return isSameGridRect(landing.rect, this.context.card.rect) ? undefined : landing;
  }

  /** 卡此刻在眼前的位置：拖之前的位置加上跟着指针挪的距离。 */
  private visualPixels(): PixelRect {
    return {
      ...this.origin,
      left: this.origin.left + this.offset.x,
      top: this.origin.top + this.offset.y,
    };
  }

  private update(): void {
    const { element, dragStore } = this.context;
    const scrolled = this.isSpaceScrolled
      ? this.context.space.scrollLeft - this.start.scrollLeft
      : 0;
    this.offset = { x: this.pointer.x - this.start.x + scrolled, y: this.pointer.y - this.start.y };
    element.style.transform = `translate(${String(this.offset.x)}px, ${String(this.offset.y)}px)`;
    const zone = this.settle.offer(this.zoneAt(this.pointer.x, this.pointer.y)) ?? HOME;
    this.zone = zone;
    this.dwell.track(zone.kind === 'merge' ? zone.cardId : null);
    if (zone.kind === 'merge' || dragStore.getState().mergePointer !== null) {
      dragStore.getState().update({ mergePointer: zone.kind === 'merge' ? this.pointer : null });
    }
    if (zone.kind === 'home') {
      this.showHome();
      return;
    }
    if (zone.kind === 'insert') {
      this.showInsert(zone);
      return;
    }
    if (zone.kind === 'empty') {
      this.showFree(this.followedRect());
      return;
    }
    this.showLifted();
  }

  /** 锚点：拖普通卡离开原处以后才画；`active` 是正对着的那道缝。 */
  private anchorsWith(active: SeamAnchors['active']): SeamAnchors | null {
    const { card } = this.context;
    if (card.status !== 'normal') {
      return null;
    }
    return {
      cards: cardsBesides(this.lifted, card),
      draggedSize: { w: card.rect.w, h: card.rect.h },
      active,
    };
  }

  /** 还在原处：别的卡都不动，没有落点框和锚点。 */
  private showHome(): void {
    this.landing = undefined;
    if (this.previewKey === 'home') {
      return;
    }
    this.previewKey = 'home';
    this.context.dragStore
      .getState()
      .update({ preview: null, pushedRects: NO_PUSHED_RECTS, anchors: null });
  }

  /** 离开了原处、还没有落点（停在卡中间、画布外）：拿走以后的样子，画锚点。 */
  private showLifted(): void {
    this.landing = undefined;
    if (this.previewKey === 'lifted') {
      return;
    }
    this.previewKey = 'lifted';
    this.context.dragStore.getState().update({
      preview: null,
      pushedRects: this.liftedMoves,
      anchors: this.anchorsWith(null),
    });
  }

  /** 插到缝里：那道缝亮成一整条，落点框在插进去的位置，要让的卡动着滑过去。 */
  private showInsert(zone: Extract<DropZone, { kind: 'insert' }>): void {
    const key = `insert:${zone.cardId}:${zone.side}`;
    if (key === this.previewKey) {
      return;
    }
    this.previewKey = key;
    const { card, dragStore } = this.context;
    const placed = insertBeside({
      others: cardsBesides(this.lifted, card),
      dragged: { id: card.id, size: { w: card.rect.w, h: card.rect.h } },
      targetId: zone.cardId,
      side: zone.side,
    });
    const [draggedPlaced, ...othersPlaced] = placed ?? [];
    if (draggedPlaced === undefined) {
      this.landing = undefined;
      dragStore.getState().update({
        preview: null,
        pushedRects: this.liftedMoves,
        anchors: this.anchorsWith(null),
      });
      return;
    }
    const { rect } = draggedPlaced;
    this.landing = { kind: 'beside', rect, targetCardId: zone.cardId, side: zone.side };
    const finalRects = new Map(
      cardsBesides(this.lifted, card).map((each) => [each.id, each.rect] as const),
    );
    for (const each of othersPlaced) {
      finalRects.set(each.id, each.rect);
    }
    dragStore.getState().update({
      preview: { rect, layer: card.status, isBlocked: false },
      pushedRects: movedRectsOf(this.cards, finalRects),
      anchors: this.anchorsWith({ cardId: zone.cardId, side: zone.side }),
    });
  }

  /** 空白处：落点吸到格子，压到别的卡就吸到附近放得下的地方，谁都不挤；都放不下是红框。 */
  private showFree(followed: GridRect): void {
    const key = `free:${String(followed.col)}:${String(followed.row)}`;
    if (key === this.previewKey) {
      return;
    }
    this.previewKey = key;
    const { card, dragStore } = this.context;
    const free = nearestFreeRect({
      desired: followed,
      others: cardsBesides(this.lifted, card).map((placed) => placed.rect),
      reach: FREE_REACH,
      rightLimit: card.status === 'pinned' ? VISIBLE_COLS : Infinity,
    });
    this.landing = free === undefined ? undefined : { kind: 'rect', rect: free };
    dragStore.getState().update({
      preview: { rect: free ?? followed, layer: card.status, isBlocked: free === undefined },
      pushedRects: this.liftedMoves,
      anchors: this.anchorsWith(null),
    });
  }

  /** 卡跟着指针走到的地方吸附到最近的格子；固定的卡整张不出画布区右边。 */
  private followedRect(): GridRect {
    const { card, environment } = this.context;
    const cell = cellNearestToCardCorner(
      this.origin.left + this.offset.x,
      this.origin.top + this.offset.y,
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
          // 让位的卡留在预览位置，等命令落地（位置已经一样）再收，中间不会跳一下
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

/** 拖标题栏移动卡片：普通卡和固定卡吸附到格子，悬浮的卡拖到哪就在哪。 */
export function useCardMove(
  card: CardState,
  actions: CardActions,
): (event: PointerEvent<HTMLElement>) => void {
  const moveOnGrid = useGridMove(card, actions);
  const moveFloating = useFloatMove(card, actions);
  return isOnGrid(card) ? moveOnGrid : moveFloating;
}
