import type { CardId, TabId } from '@openatelier/sdk';
import type { GridRect } from '@openatelier/client-core';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 拖动时落点的预览：在哪个区、哪一块、放不放得下。 */
interface DropPreview {
  readonly rect: GridRect;
  readonly isPinnedZone: boolean;
  readonly isValid: boolean;
}

/** 拖动中的临时状态，只在界面上，不进模型。 */
export interface DragState {
  readonly preview: DropPreview | null;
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

const IDLE = {
  preview: null,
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
