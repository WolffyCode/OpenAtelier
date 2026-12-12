import type { PixelRect, WindowEdge, PlaceMenu, PopupMenuEntry } from '@openatelier/ui';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 内核的弹层状态（需求 0263）：菜单、确认框、提示，加上浮层此刻占的那块。只在界面上、不进模型、不持久化。
// 画布、浮岛、设置各有自己的界面状态，不往这里放；它们要开菜单、出提示都调这里。

/** 菜单里的一行：公共弹出菜单的一项，加上选了它做什么（需求 0075）。 */
export type MenuEntry =
  | (Extract<PopupMenuEntry, { readonly kind: 'item' }> & { readonly onSelect: () => void })
  | { readonly kind: 'separator' };

/** 一个打开着的菜单：在哪弹出、给读屏的名字、有哪些行，对着谁开。 */
export interface MenuRequest {
  readonly anchor: { readonly x: number; readonly y: number };
  readonly label: string;
  readonly entries: readonly MenuEntry[];
  /** 菜单对着的那个东西（页签、窄条的画布图标）：开着时描一圈线。 */
  readonly target?: HTMLElement | undefined;
  /** 点一下开、再点一下关的按钮（标题栏的「⋯」、浮岛上的缩放比例）：在它上面按下不算点在菜单外面。 */
  readonly opener?: HTMLElement | undefined;
  /** 量好大小以后摆在哪（从浮岛弹出的菜单往画布里面弹，需求 0195）；不给就放在 `anchor` 上。 */
  readonly place?: PlaceMenu | undefined;
  /** 从贴着这条边的那一条长出来、关的时候缩回去（需求 0196）；不给就没有这段动画。 */
  readonly growFromEdge?: WindowEdge | undefined;
}

/** 确认框里的一组列表（比如关有联动的卡时「它关联着」「被这些关联」），每行可以带一个颜色点。 */
interface ConfirmSection {
  readonly heading: string;
  readonly rows: readonly { readonly text: string; readonly color?: string | undefined }[];
}

/** 一个确认框。 */
export interface ConfirmRequest {
  readonly title: string;
  readonly body: string;
  readonly sections?: readonly ConfirmSection[] | undefined;
  /** 列表下面的说明，一句一行。 */
  readonly notes?: readonly string[] | undefined;
  readonly confirmLabel: string;
  readonly isDanger: boolean;
  readonly onConfirm: () => void;
}

/** 提示上的一个按钮（比如「撤销」）：点了做 `run`，提示随即消失。 */
interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

/** 底部的一条提示。 */
interface Toast {
  readonly id: number;
  readonly text: string;
  readonly tone: 'info' | 'warn';
  readonly action?: ToastAction | undefined;
}

/** 带按钮的提示：`durationMs` 以后自己消失，按钮也就点不到了。 */
interface ActionToastRequest {
  readonly text: string;
  readonly action: ToastAction;
  readonly durationMs: number;
}

/** 一个框四边各往里让多少。 */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** 四边都不让。 */
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * 浮层此刻占的那块（需求 0263）：贴着窗口边的那一条（现在是浮岛）自己登记，别处只读。提示、顶上提示、放大的卡、
 * 从那一条弹出的东西按它让开、按它摆。内核只认「占了哪块、贴哪条边」，不认是谁占的。
 */
export interface FloatingBar {
  /** 此刻在屏幕上的框（视口坐标）：藏成圆点时是圆点的框；没有那一条时是 `null`。 */
  readonly box: PixelRect | null;
  /** 贴着哪条边：从它弹出的东西从这一侧长出来。 */
  readonly edge: WindowEdge;
  /** 藏成了一个圆点（⌘\，需求 0195）：小地图、边缘提示跟着藏起来。 */
  readonly isHidden: boolean;
  /** 放大的卡、开着的设置页要让开的那一条（设计第 10.2 节）；藏成圆点时不让。 */
  readonly insets: Insets;
  /**
   * 设置入口此刻的框（视口坐标，需求 0196）：设置面板打开、关上的动画从这里长出、缩回去。没有时是 `null`，设置面板从
   * 中间出来。只在动画开始那一刻读。
   */
  readonly settingsEntryBox: PixelRect | null;
}

const NO_FLOATING_BAR: FloatingBar = {
  box: null,
  edge: 'bottom',
  isHidden: false,
  insets: NO_INSETS,
  settingsEntryBox: null,
};

/** 贴边那一条在页面上的记号：从它上面的按钮弹出东西时，往上找到它量框。 */
export const FLOATING_BAR_SELECTOR = '[data-island-edge]';

/** 内核的弹层状态。 */
export interface OverlayState {
  readonly menu: MenuRequest | null;
  readonly confirmation: ConfirmRequest | null;
  readonly toasts: readonly Toast[];
  readonly floatingBar: FloatingBar;
  // 写成函数属性而不是方法：组件用 useOverlays((state) => state.openMenu) 单独取出来调，方法签名会被当成要绑 this
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly closeConfirmation: () => void;
  readonly showToast: (text: string, tone?: Toast['tone']) => void;
  readonly showActionToast: (request: ActionToastRequest) => void;
  readonly dismissToast: (toastId: number) => void;
  /** 那一条登记自己此刻占的那块；只给出变了的几项。 */
  readonly reportFloatingBar: (update: Partial<FloatingBar>) => void;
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
      floatingBar: NO_FLOATING_BAR,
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
      reportFloatingBar: (update) =>
        set((state) => ({ floatingBar: { ...state.floatingBar, ...update } })),
    };
  });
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
