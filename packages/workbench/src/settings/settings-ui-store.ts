import { createContext, useContext } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 设置的界面状态（需求 0263 从共用的界面状态里拆出来）：只在界面上，不进模型、不持久化。

/** 设置只在界面上的临时状态。 */
export interface SettingsUiState {
  /** 下次打开设置时光标放进搜索框：用键盘打开的才放（需求 0048）。 */
  readonly isSearchExpected: boolean;
  // 写成函数属性而不是方法：组件单独取出来调，方法签名会被当成要绑 this
  readonly expectSearch: () => void;
  readonly forgetSearch: () => void;
}

/** 建一份设置的界面状态；每个工作台一份，测试之间互不影响。 */
export function createSettingsUiStore(): StoreApi<SettingsUiState> {
  return createStore<SettingsUiState>()((set) => ({
    isSearchExpected: false,
    expectSearch: () => set({ isSearchExpected: true }),
    forgetSearch: () => set({ isSearchExpected: false }),
  }));
}

/** 工作台里设置的界面状态。 */
export const SettingsUiStoreContext = createContext<StoreApi<SettingsUiState> | null>(null);

/** 取设置界面状态的 store。 */
export function useSettingsUiStore(): StoreApi<SettingsUiState> {
  const store = useContext(SettingsUiStoreContext);
  if (store === null) {
    throw new Error('设置的界面状态只能在 Workbench 里面用');
  }
  return store;
}
