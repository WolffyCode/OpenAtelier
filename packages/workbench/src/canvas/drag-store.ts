import type { GridRect, InsertSide, PushResult } from '@openatelier/client-core';
import type { CardId, GridSize, TabId } from '@openatelier/sdk';
import type { GridStatus } from './card-layers.ts';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 拖动时落点的预览：画在哪一层、占哪一块、放不放得下。 */
interface DropPreview {
  readonly rect: GridRect;
  /** 悬浮的卡不吸附格子，没有落点预览，所以只会是普通或固定那一层。 */
  readonly layer: GridStatus;
  /** 附近都放不下：画成红框，松手回原处。 */
  readonly isBlocked: boolean;
}

/** 合并的目标卡，以及停够了没有。 */
export interface MergeTarget {
  readonly cardId: CardId;
  readonly isReady: boolean;
}

/**
 * 缝里的锚点（需求 0013）：拿走被拖的东西以后各张普通卡在哪，每张卡四条边的缝里画一个小短线；
 * 正对着的那道缝亮成一整条。
 */
export interface SeamAnchors {
  readonly cards: readonly { readonly id: CardId; readonly rect: GridRect }[];
  /** 被拖的东西多大：下面放不下它的卡没有下边那道缝。 */
  readonly draggedSize: GridSize;
  readonly active: { readonly cardId: CardId; readonly side: InsertSide } | null;
}

/** 拖动中的临时状态，只在界面上，不进模型。 */
export interface DragState {
  readonly preview: DropPreview | null;
  /** 拖动、缩放时画布背景浮现网格点。 */
  readonly isGridVisible: boolean;
  /** 要让开的卡（插进一排时让位、缩放时挤开）：它们按这里的位置画，CSS 过渡让它们动着让开。 */
  readonly pushedRects: ReadonlyMap<CardId, GridRect>;
  /** 被拖起来的卡、页签：画得淡一些。 */
  readonly liftedCardId: CardId | null;
  readonly liftedTabId: TabId | null;
  /**
   * 指针在哪张卡的合并区里：整张卡染绿，在 0.35 秒里亮满（`isReady`），亮满了松手才并进去。
   */
  readonly mergeTarget: MergeTarget | null;
  /** 合并的提示跟着指针（屏幕坐标），浮在拖着的卡上面：画在目标卡中间会被拖着的卡挡住。 */
  readonly mergePointer: { readonly x: number; readonly y: number } | null;
  /** 缝里的锚点；刚拿起来、指针还在原处时，以及拖固定卡、悬浮卡时没有。 */
  readonly anchors: SeamAnchors | null;
  /** 页签在自己标题栏里调顺序时的插入位置。 */
  readonly tabInsertion: { readonly cardId: CardId; readonly index: number } | null;
  /** 跟着指针走的页签小标签。 */
  readonly ghost: { readonly x: number; readonly y: number; readonly label: string } | null;
  update(change: Partial<Omit<DragState, 'update' | 'reset'>>): void;
  reset(): void;
}

/** 没有卡被挤开时都用这一个空表：选择器拿到的还是同一个值，别的卡不会跟着重画。 */
export const NO_PUSHED_RECTS: ReadonlyMap<CardId, GridRect> = new Map();

/** 挤占的结果里，除了正在拖、正在缩放的那张以外被挤开的卡：它们按这里的位置画，带着过渡让开。 */
export function pushedRectsOf(pushed: PushResult, movingId: CardId): ReadonlyMap<CardId, GridRect> {
  const rects = new Map<CardId, GridRect>();
  for (const placed of pushed) {
    if (placed.id !== movingId) {
      rects.set(placed.id, placed.rect);
    }
  }
  return rects.size === 0 ? NO_PUSHED_RECTS : rects;
}

const IDLE = {
  preview: null,
  isGridVisible: false,
  pushedRects: NO_PUSHED_RECTS,
  liftedCardId: null,
  liftedTabId: null,
  mergeTarget: null,
  mergePointer: null,
  anchors: null,
  tabInsertion: null,
  ghost: null,
} as const;

/** 每张画布一份拖动状态。 */
export function createDragStore(): StoreApi<DragState> {
  return createStore<DragState>()((set) => ({
    ...IDLE,
    update: (change) => set(change),
    reset: () => set(IDLE),
  }));
}

/** 当前画布的拖动状态。 */
export const DragStoreContext = createContext<StoreApi<DragState> | null>(null);

function useDragStoreApi(): StoreApi<DragState> {
  const store = useContext(DragStoreContext);
  if (store === null) {
    throw new Error('拖动状态只能在画布里面用');
  }
  return store;
}

/** 读拖动状态里的一部分；它变了就重画。 */
export function useDrag<Selected>(select: (state: DragState) => Selected): Selected {
  return useStore(useDragStoreApi(), select);
}

/** 拿到拖动状态本身，在事件处理里读写，不触发重画。 */
export function useDragStore(): StoreApi<DragState> {
  return useDragStoreApi();
}
