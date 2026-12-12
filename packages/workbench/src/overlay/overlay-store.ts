import type {
  ActionToastRequest,
  PixelRect,
  ConfirmRequest,
  MenuRequest,
  OverlaysApi,
  ToastAction,
  ToastTone,
} from '@openatelier/ui';
import type { DisplayText } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 内核的弹层状态（需求 0263）：菜单、确认框、提示，加上设置入口此刻的框。只在界面上、不进模型、不持久化。
// 画布、浮岛、设置各有自己的界面状态，不往这里放；它们要开菜单、出提示经内核的弹层服务（需求 0264，`overlaysContract`），
// 贴边那一条占了哪块登记进避让区（`avoidContract`）。

/** 底部的一条提示。 */
interface Toast {
  readonly id: number;
  readonly text: DisplayText;
  readonly tone: ToastTone;
  readonly action?: ToastAction | undefined;
}

/** 内核的弹层状态。 */
export interface OverlayState {
  readonly menu: MenuRequest | null;
  readonly confirmation: ConfirmRequest | null;
  readonly toasts: readonly Toast[];
  /**
   * 设置入口此刻的框（视口坐标，需求 0196）：设置面板打开、关上的动画从这里长出、缩回去。没有时是 `null`，设置面板从
   * 中间出来。只在动画开始那一刻读。齿轮插进侧边栏时改走侧边栏（需求 0275）。
   */
  readonly settingsEntryBox: PixelRect | null;
  /** 画布此刻被盖着没有（需求 0281）：内核的画布层算好记在这，`inert` 和弹层服务读同一个值。 */
  readonly isCanvasCovered: boolean;
  // 写成函数属性而不是方法：弹层服务的实现、内核的弹层组件单独取出来调，方法签名会被当成要绑 this
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly closeConfirmation: () => void;
  readonly showToast: (text: DisplayText, tone?: ToastTone) => void;
  readonly showActionToast: (request: ActionToastRequest) => void;
  readonly dismissToast: (toastId: number) => void;
  /** 浮岛量好齿轮的框时登记。 */
  readonly reportSettingsEntryBox: (box: PixelRect | null) => void;
  readonly reportCanvasCovered: (isCovered: boolean) => void;
}

const TOAST_MS = 2400;

/** 建一份弹层状态；每个工作台一份，测试之间互不影响。 */
export function createOverlayStore(): StoreApi<OverlayState> {
  let nextToastId = 0;
  return createStore<OverlayState>()((set) => {
    const dismiss = (toastId: number): void => {
      set((state) => ({ toasts: state.toasts.filter((each) => each.id !== toastId) }));
    };
    return {
      menu: null,
      confirmation: null,
      toasts: [],
      settingsEntryBox: null,
      isCanvasCovered: false,
      openMenu: (menu) => set({ menu }),
      closeMenu: () => set({ menu: null }),
      askToConfirm: (confirmation) => set({ confirmation, menu: null }),
      closeConfirmation: () => set({ confirmation: null }),
      showToast: (text, tone = 'info') => {
        nextToastId += 1;
        const toast: Toast = { id: nextToastId, text, tone };
        set((state) => ({ toasts: [...state.toasts, toast] }));
        setTimeout(() => dismiss(toast.id), TOAST_MS);
      },
      showActionToast: ({ text, action, durationMs }) => {
        nextToastId += 1;
        const toast: Toast = { id: nextToastId, text, tone: 'info', action };
        set((state) => ({ toasts: [...state.toasts, toast] }));
        setTimeout(() => dismiss(toast.id), durationMs);
      },
      dismissToast: (toastId) => dismiss(toastId),
      reportSettingsEntryBox: (settingsEntryBox) => set({ settingsEntryBox }),
      reportCanvasCovered: (isCanvasCovered) => set({ isCanvasCovered }),
    };
  });
}

/** 弹层服务的实现（需求 0264）：转给这份弹层状态；工作台装配时挂进内核。 */
export function overlaysApiOf(store: StoreApi<OverlayState>): OverlaysApi {
  return {
    openMenu: (menu) => store.getState().openMenu(menu),
    closeMenu: () => store.getState().closeMenu(),
    currentMenu: () => store.getState().menu,
    askToConfirm: (request) => store.getState().askToConfirm(request),
    showToast: (text, tone) => store.getState().showToast(text, tone),
    showActionToast: (request) => store.getState().showActionToast(request),
    isCanvasCovered: () => store.getState().isCanvasCovered,
    // 只在盖没盖着变了时通知：菜单、提示变了不叫画布重画
    subscribeCovered: (listener) =>
      store.subscribe((state, previous) => {
        if (state.isCanvasCovered !== previous.isCanvasCovered) {
          listener();
        }
      }),
  };
}

/** 工作台的弹层状态。 */
export const OverlayStoreContext = createContext<StoreApi<OverlayState> | null>(null);

/** 取弹层状态的 store：事件处理里要读此刻的值、又不想因为它变了就重画时用。 */
export function useOverlayStore(): StoreApi<OverlayState> {
  const store = useContext(OverlayStoreContext);
  if (store === null) {
    throw new Error('弹层状态只能在 Workbench 里面用');
  }
  return store;
}

/** 读弹层状态里的一部分；它变了就重画。 */
export function useOverlays<Selected>(select: (state: OverlayState) => Selected): Selected {
  return useStore(useOverlayStore(), select);
}
