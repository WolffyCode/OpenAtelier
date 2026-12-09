import type { WorldRect } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 拖动中的临时状态，只在界面上，不进模型；拖着的东西每次移动只改 DOM，不写这里（需求 0186）。 */
export interface DragState {
  /** 拖动、改大小时画布背景的网格点亮一点。 */
  readonly isGridVisible: boolean;
  /** 被拖起来的卡、页签：卡带阴影盖在最上面，页签画得淡一些。 */
  readonly liftedCardId: CardId | null;
  readonly liftedTabId: TabId | null;
  /** 页签插进一张卡的页签条时插在第几个。 */
  readonly tabInsertion: { readonly cardId: CardId; readonly index: number } | null;
  /** 页签拖到空处要变成的新卡在哪（世界坐标）：画成虚线框。 */
  readonly newCardPreview: WorldRect | null;
  /** 跟着指针走的页签小标签。 */
  readonly ghost: { readonly x: number; readonly y: number; readonly label: string } | null;
  update(change: Partial<Omit<DragState, 'update' | 'reset'>>): void;
  reset(): void;
}

const IDLE = {
  isGridVisible: false,
  liftedCardId: null,
  liftedTabId: null,
  tabInsertion: null,
  newCardPreview: null,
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
