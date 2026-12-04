import type { GridRect, PushResult } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import type { GridStatus } from './card-layers.ts';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 拖动时落点的预览：画在哪一层、占哪一块、放不放得下。 */
interface DropPreview {
  readonly rect: GridRect;
  /** 悬浮的卡不吸附格子，没有落点预览，所以只会是普通或固定那一层。 */
  readonly layer: GridStatus;
  /** 固定的卡放在这里会把别的固定卡挤出画布区：画成放不下的样子，松手回原处。 */
  readonly isBlocked: boolean;
}

/** 拖动中的临时状态，只在界面上，不进模型。 */
export interface DragState {
  readonly preview: DropPreview | null;
  /** 拖动、缩放时画布背景浮现网格点。 */
  readonly isGridVisible: boolean;
  /** 被拖的那张卡会把这些卡挤开；它们按这里的位置画，CSS 过渡让它们动着让开。 */
  readonly pushedRects: ReadonlyMap<CardId, GridRect>;
  /** 被拖起来的卡、页签：画得淡一些。 */
  readonly liftedCardId: CardId | null;
  readonly liftedTabId: TabId | null;
  /** 指针停在哪张卡的标题栏上，松手就并进去。 */
  readonly mergeTargetCardId: CardId | null;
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
  mergeTargetCardId: null,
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
