import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import type { PopupMenuEntry } from '@openatelier/ui';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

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
  /** 点一下开、再点一下关的按钮（标题栏的「⋯」）：在它上面按下不算点在菜单外面。 */
  readonly opener?: HTMLElement | undefined;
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

/** 提示上的一个按钮（比如整理完的「撤销」）：点了照做，提示跟着撤掉。 */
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

/** 出提示时可选的：语气（默认 info）、带一个按钮。 */
interface ToastOptions {
  readonly tone?: Toast['tone'] | undefined;
  readonly action?: ToastAction | undefined;
}

/**
 * 不是用户亲手开的（agent 在后台开的）新卡不在眼前时，画布边上朝它的方向出的小胶囊（需求 0190）：点它飞过去。
 * 落在不在前台的画布上的，切过去时才出；`shownAt` 是它第一次画出来的时刻（`performance.now()`），还没画过是 `null`。
 */
export interface EdgeBeacon {
  readonly canvasId: CanvasId;
  readonly cardId: CardId;
  readonly tabId: TabId;
  readonly shownAt: number | null;
}

/** 只在界面上的临时状态：菜单、确认框、提示、当前焦点卡。都不进模型、不持久化。 */
export interface UiState {
  readonly menu: MenuRequest | null;
  readonly confirmation: ConfirmRequest | null;
  readonly toasts: readonly Toast[];
  readonly focusedCardId: CardId | null;
  /** 不在前台、但按规则打开了东西的画布：图标栏它的图标上有个提示点，切过去就消失。 */
  readonly hintedCanvasIds: ReadonlySet<CanvasId>;
  /** 下次打开设置时光标放进搜索框：用键盘打开的才放（需求 0048）。 */
  readonly isSettingsSearchExpected: boolean;
  /** 正在原地改名的页签（需求 0151）：页签条上它的名字换成输入框；没有在改的是 `null`。 */
  readonly renamingTabId: TabId | null;
  /** 画布边上的小胶囊，新的在前；同一张卡只留最新的一个。 */
  readonly beacons: readonly EdgeBeacon[];
  /** 最近选中过的卡，最近的在前（找卡片按它排，需求 0191）。卡的 id 跨画布不重，所有画布记在一起。 */
  readonly recentCardIds: readonly CardId[];
  /** 找卡片的面板开着没有（⌘E，需求 0191）。 */
  readonly isCardFinderOpen: boolean;
  /** 正在滑到新位置的卡（一键整理和撤销，需求 0194）：这一阵子它们的 transform 带过渡。 */
  readonly slidingCardIds: ReadonlySet<CardId>;
  /** 小地图开着没有（需求 0191）：默认开。记在这台电脑上要等浮岛（0195）的本机偏好，现在只管这次打开。 */
  readonly isMinimapShown: boolean;
  // 写成函数属性而不是方法：组件用 useUi((state) => state.openMenu) 单独取出来调，方法签名会被当成要绑 this
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly closeConfirmation: () => void;
  readonly showToast: (text: string, options?: ToastOptions) => void;
  readonly dismissToast: (toastId: number) => void;
  readonly focusCard: (cardId: CardId | null) => void;
  readonly hintCanvas: (canvasId: CanvasId) => void;
  readonly clearCanvasHint: (canvasId: CanvasId) => void;
  readonly expectSettingsSearch: () => void;
  readonly forgetSettingsSearch: () => void;
  readonly startRenaming: (tabId: TabId) => void;
  readonly stopRenaming: () => void;
  readonly addBeacon: (beacon: Omit<EdgeBeacon, 'shownAt'>) => void;
  /** 这张画布上还没画过的胶囊记下画出来的时刻，最多留多久从这一刻算。 */
  readonly markBeaconsShown: (canvasId: CanvasId, now: number) => void;
  readonly removeBeacon: (cardId: CardId) => void;
  readonly openCardFinder: () => void;
  readonly closeCardFinder: () => void;
  readonly toggleMinimap: () => void;
  /** 这几张卡接下来挪的那一下滑过去，`SLIDE_MS` 后停。 */
  readonly slideCards: (cardIds: readonly CardId[]) => void;
}

const TOAST_MS = 2400;
// 带按钮的提示（整理完的「撤销」）留久一点，来得及点（设计第 3.6 节）
const ACTION_TOAST_MS = 6000;
/** 卡滑到新位置要多久（设计第 3.6 节：0.42 秒）：卡的过渡时长也用它。 */
export const SLIDE_MS = 420;
// 最近选中过的卡记这么多张，够找卡片排前面那一截
const RECENT_CARD_LIMIT = 50;

type BeaconSlice = Pick<UiState, 'beacons' | 'addBeacon' | 'markBeaconsShown' | 'removeBeacon'>;

/** 边缘胶囊那几样（需求 0190）：记一个、记下画出来的时刻、撤掉。 */
function beaconActionsOf(
  set: (update: (state: UiState) => Partial<UiState> | UiState) => void,
): BeaconSlice {
  return {
    beacons: [],
    addBeacon: (beacon) =>
      set((state) => ({
        beacons: [
          { ...beacon, shownAt: null },
          ...state.beacons.filter((each) => each.cardId !== beacon.cardId),
        ],
      })),
    markBeaconsShown: (canvasId, now) =>
      set((state) => {
        const isAnyUnshown = state.beacons.some(
          (beacon) => beacon.canvasId === canvasId && beacon.shownAt === null,
        );
        if (!isAnyUnshown) {
          return state;
        }
        return {
          beacons: state.beacons.map((beacon) =>
            beacon.canvasId === canvasId && beacon.shownAt === null
              ? { ...beacon, shownAt: now }
              : beacon,
          ),
        };
      }),
    removeBeacon: (cardId) =>
      set((state) => {
        if (!state.beacons.some((beacon) => beacon.cardId === cardId)) {
          return state;
        }
        return { beacons: state.beacons.filter((beacon) => beacon.cardId !== cardId) };
      }),
  };
}

type ToastSlice = Pick<UiState, 'toasts' | 'showToast' | 'dismissToast'>;

/** 底部的提示：出一条，几秒后自己撤；带按钮的留 6 秒。 */
function toastActionsOf(
  set: (update: (state: UiState) => Partial<UiState> | UiState) => void,
): ToastSlice {
  let nextToastId = 0;
  const dismissToast = (toastId: number): void =>
    set((state) => ({ toasts: state.toasts.filter((each) => each.id !== toastId) }));
  return {
    toasts: [],
    showToast: (text, options = {}) => {
      nextToastId += 1;
      const toast: Toast = {
        id: nextToastId,
        text,
        tone: options.tone ?? 'info',
        action: options.action,
      };
      set((state) => ({ toasts: [...state.toasts, toast] }));
      const lifetime = toast.action === undefined ? TOAST_MS : ACTION_TOAST_MS;
      setTimeout(() => dismissToast(toast.id), lifetime);
    },
    dismissToast,
  };
}

/** 建一份界面临时状态；每个工作台一份，测试之间互不影响。 */
export function createUiStore(): StoreApi<UiState> {
  return createStore<UiState>()((set) => ({
    menu: null,
    confirmation: null,
    ...toastActionsOf(set),
    focusedCardId: null,
    openMenu: (menu) => set({ menu }),
    closeMenu: () => set({ menu: null }),
    askToConfirm: (confirmation) => set({ confirmation, menu: null }),
    closeConfirmation: () => set({ confirmation: null }),
    focusCard: (focusedCardId) =>
      set((state) => ({
        focusedCardId,
        recentCardIds:
          focusedCardId === null
            ? state.recentCardIds
            : [focusedCardId, ...state.recentCardIds.filter((id) => id !== focusedCardId)].slice(
                0,
                RECENT_CARD_LIMIT,
              ),
      })),
    recentCardIds: [],
    isCardFinderOpen: false,
    openCardFinder: () => set({ isCardFinderOpen: true, menu: null }),
    closeCardFinder: () => set({ isCardFinderOpen: false }),
    isMinimapShown: true,
    toggleMinimap: () => set((state) => ({ isMinimapShown: !state.isMinimapShown })),
    slidingCardIds: new Set(),
    slideCards: (cardIds) => {
      set({ slidingCardIds: new Set(cardIds) });
      setTimeout(() => set({ slidingCardIds: new Set() }), SLIDE_MS);
    },
    hintedCanvasIds: new Set(),
    isSettingsSearchExpected: false,
    renamingTabId: null,
    startRenaming: (renamingTabId) => set({ renamingTabId, menu: null }),
    stopRenaming: () => set({ renamingTabId: null }),
    ...beaconActionsOf(set),
    expectSettingsSearch: () => set({ isSettingsSearchExpected: true }),
    forgetSettingsSearch: () => set({ isSettingsSearchExpected: false }),
    hintCanvas: (canvasId) =>
      set((state) => ({ hintedCanvasIds: new Set([...state.hintedCanvasIds, canvasId]) })),
    clearCanvasHint: (canvasId) =>
      set((state) => {
        if (!state.hintedCanvasIds.has(canvasId)) {
          return state;
        }
        const hintedCanvasIds = new Set(state.hintedCanvasIds);
        hintedCanvasIds.delete(canvasId);
        return { hintedCanvasIds };
      }),
  }));
}

/** 工作台的界面临时状态。 */
export const UiStoreContext = createContext<StoreApi<UiState> | null>(null);

/** 取界面临时状态的 store：事件处理里要读此刻的值、又不想因为它变了就重画时用。 */
export function useUiStore(): StoreApi<UiState> {
  const store = useContext(UiStoreContext);
  if (store === null) {
    throw new Error('界面临时状态只能在 Workbench 里面用');
  }
  return store;
}

/** 读界面临时状态里的一部分；它变了就重画。 */
export function useUi<Selected>(select: (state: UiState) => Selected): Selected {
  return useStore(useUiStore(), select);
}
