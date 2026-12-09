import type { WorldRect } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 小标签离指针多远
const GHOST_OFFSET_PX = 12;

/** 拖动中的临时状态，只在界面上，不进模型；拖着的东西每次移动只改 DOM，不写这里（需求 0186）。 */
export interface DragState {
  /** 拖动、改大小时画布背景的网格点亮一点。 */
  readonly isGridVisible: boolean;
  /** 被拖起来的卡、页签：卡带阴影盖在最上面，页签画得淡一些。 */
  readonly liftedCardId: CardId | null;
  readonly liftedTabId: TabId | null;
  /** 页签插进一张卡的页签条时插在第几个。 */
  readonly tabInsertion: { readonly cardId: CardId; readonly index: number } | null;
  /** 拖着的卡在别的卡的标题栏上停够了、松手就并进去的那张卡：它的标题栏染绿（需求 0188）。 */
  readonly mergeTargetId: CardId | null;
  /**
   * 页签拖到空处要变成的新卡（世界坐标）：画成虚线框。只在刚变成「变成新卡」时写这里，之后跟着指针挪由
   * {@link moveNewCardPreview} 直接改 DOM。
   */
  readonly newCardPreview: WorldRect | null;
  /** 虚线框的元素，{@link moveNewCardPreview} 用它改位置；不是状态，改它不重画。 */
  readonly previewRef: { current: HTMLElement | null };
  /**
   * 跟着指针走的小标签：拖页签时是页签的名字；卡要并进别的卡时是缩成的小条，带一句提示。只在内容变了时写这里，
   * 跟着指针挪由 {@link moveGhost} 直接改 DOM。
   */
  readonly ghost: DragGhostContent | null;
  /** 小标签的元素，{@link moveGhost} 用它改位置；不是状态，改它不重画。 */
  readonly ghostRef: { current: HTMLElement | null };
  update(change: Partial<Omit<DragState, 'update' | 'reset' | 'ghostRef' | 'previewRef'>>): void;
  reset(): void;
}

/** 小标签上写什么、刚出现时在哪（屏幕坐标）。 */
interface DragGhostContent {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  /** 小条上的提示，比如「松手并成页签」。 */
  readonly hint?: string | undefined;
}

const IDLE = {
  isGridVisible: false,
  liftedCardId: null,
  liftedTabId: null,
  tabInsertion: null,
  mergeTargetId: null,
  newCardPreview: null,
  ghost: null,
} as const;

/** 每张画布一份拖动状态。 */
export function createDragStore(): StoreApi<DragState> {
  const ghostRef: { current: HTMLElement | null } = { current: null };
  const previewRef: { current: HTMLElement | null } = { current: null };
  return createStore<DragState>()((set) => ({
    ...IDLE,
    ghostRef,
    previewRef,
    update: (change) => set(change),
    reset: () => set(IDLE),
  }));
}

/** 小标签的位置：放在指针右下一点，不挡住指针下面的东西。 */
export function ghostTransformOf(x: number, y: number): string {
  return `translate(${String(x + GHOST_OFFSET_PX)}px, ${String(y + GHOST_OFFSET_PX)}px)`;
}

/** 虚线框在世界层里的位置。 */
export function previewTransformOf(rect: WorldRect): string {
  return `translate(${String(rect.x)}px, ${String(rect.y)}px)`;
}

/** 虚线框跟着指针挪：直接改 DOM，不写状态；大小开拖时就定了。 */
export function moveNewCardPreview(store: StoreApi<DragState>, rect: WorldRect): void {
  const element = store.getState().previewRef.current;
  if (element !== null) {
    element.style.transform = previewTransformOf(rect);
  }
}

/** 小标签跟着指针挪：直接改 DOM，不写状态（需求 0186：拖动中不走 React）。 */
export function moveGhost(store: StoreApi<DragState>, x: number, y: number): void {
  const element = store.getState().ghostRef.current;
  if (element !== null) {
    element.style.transform = ghostTransformOf(x, y);
  }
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
