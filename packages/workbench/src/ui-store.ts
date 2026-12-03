import type { CardId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 菜单里的一行。 */
export type MenuEntry =
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      readonly icon?: string | undefined;
      readonly meta?: string | undefined;
      readonly isDisabled?: boolean | undefined;
      readonly onSelect: () => void;
    }
  | { readonly kind: 'heading'; readonly label: string }
  | { readonly kind: 'separator' };

/** 一个打开着的菜单：在哪弹出、给读屏的名字、有哪些行。 */
export interface MenuRequest {
  readonly anchor: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly entries: readonly MenuEntry[];
}

/** 一个确认框。 */
export interface ConfirmRequest {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly isDanger: boolean;
  readonly onConfirm: () => void;
}

/** 底部的一条提示。 */
export interface Toast {
  readonly id: number;
  readonly text: string;
  readonly tone: 'info' | 'warn';
}

/** 只在界面上的临时状态：菜单、确认框、提示、当前焦点卡。都不进模型、不持久化。 */
export interface UiState {
  readonly menu: MenuRequest | null;
  readonly confirmation: ConfirmRequest | null;
  readonly toasts: readonly Toast[];
  readonly focusedCardId: CardId | null;
  // 写成函数属性而不是方法：组件用 useUi((state) => state.openMenu) 单独取出来调，方法签名会被当成要绑 this
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly closeConfirmation: () => void;
  readonly showToast: (text: string, tone?: Toast['tone']) => void;
  readonly focusCard: (cardId: CardId | null) => void;
}

const TOAST_MS = 2400;

/** 建一份界面临时状态；每个工作台一份，测试之间互不影响。 */
export function createUiStore(): StoreApi<UiState> {
  let nextToastId = 0;
  return createStore<UiState>()((set) => ({
    menu: null,
    confirmation: null,
    toasts: [],
    focusedCardId: null,
    openMenu: (menu) => set({ menu }),
    closeMenu: () => set({ menu: null }),
    askToConfirm: (confirmation) => set({ confirmation, menu: null }),
    closeConfirmation: () => set({ confirmation: null }),
    showToast: (text, tone = 'info') => {
      nextToastId += 1;
      const toast: Toast = { id: nextToastId, text, tone };
      set((state) => ({ toasts: [...state.toasts, toast] }));
      setTimeout(() => {
        set((state) => ({ toasts: state.toasts.filter((each) => each.id !== toast.id) }));
      }, TOAST_MS);
    },
    focusCard: (focusedCardId) => set({ focusedCardId }),
  }));
}

/** 工作台的界面临时状态。 */
export const UiStoreContext = createContext<StoreApi<UiState> | null>(null);

/** 读界面临时状态里的一部分；它变了就重画。 */
export function useUi<Selected>(select: (state: UiState) => Selected): Selected {
  const store = useContext(UiStoreContext);
  if (store === null) {
    throw new Error('useUi 只能在 Workbench 里面用');
  }
  return useStore(store, select);
}
