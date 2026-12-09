import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import type { PlaceMenu, PopupMenuEntry } from '@openatelier/ui';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  DEFAULT_ISLAND_PLACEMENT,
  type IslandEdge,
  type IslandPlacement,
} from './island/island-geometry.ts';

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
  /** 从浮岛贴着的这条边长出来、关的时候缩回去（需求 0196）；不给就没有这段动画。 */
  readonly growFromEdge?: IslandEdge | undefined;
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

/** 屏幕上的一个框：视口坐标。 */
export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 不是用户亲手开的（agent 在后台开的）新卡不在眼前时，画布边上朝它的方向出的小胶囊（需求 0190）：点它飞过去。
 * 落在不在前台的画布上的，切过去时才出；`shownAt` 是它第一次画出来的时刻（`performance.now()`），还没画过是 `null`。
 */
export interface EdgeBeacon {
  readonly canvasId: CanvasId;
  readonly cardId: CardId;
  readonly tabId: TabId;
  /** 开在一张新卡里（写「新开了」）；投进已有的卡（选择已有、调顺序）写「打开了」。 */
  readonly isNewCard: boolean;
  readonly shownAt: number | null;
}

/** 只在界面上的临时状态：菜单、确认框、提示、当前焦点卡。都不进模型、不持久化。 */
export interface UiState {
  readonly menu: MenuRequest | null;
  readonly confirmation: ConfirmRequest | null;
  readonly toasts: readonly Toast[];
  readonly focusedCardId: CardId | null;
  /** 不在前台、但按规则打开了东西的画布：浮岛的画布按钮和画布列表里它那一行上有个提示点，切过去就消失。 */
  readonly hintedCanvasIds: ReadonlySet<CanvasId>;
  /** 下次打开设置时光标放进搜索框：用键盘打开的才放（需求 0048）。 */
  readonly isSettingsSearchExpected: boolean;
  /** 正在原地改名的页签（需求 0151）：页签条上它的名字换成输入框；没有在改的是 `null`。 */
  readonly renamingTabId: TabId | null;
  /**
   * 浮岛停在哪（需求 0195）：贴着哪条边、沿着边走到了哪。小地图、从浮岛弹出的菜单和面板按它决定往哪边长；
   * 放大的卡按它让开浮岛那一条。只在松手贴好时变，拖动中不变。
   */
  readonly islandPlacement: IslandPlacement;
  /** ⌘\ 把浮岛收成了一个圆点（需求 0195）：这时小地图、边缘提示都藏起来。不存，重开都在。 */
  readonly isIslandCollapsed: boolean;
  /**
   * 浮岛此刻在屏幕上的框（需求 0196）：收成圆点时是圆点的框；挪位置、改窗口大小、收起展开、设置开关时都会更新。
   * 底部提示、边缘提示要让开它；没有浮岛时是 `null`。
   */
  readonly islandBox: ScreenBox | null;
  /**
   * 设置面板打开、关上的动画原点（需求 0196，跟设置部门约定的名字）：浮岛上齿轮按钮的屏幕框，收成圆点时是圆点的框；
   * 跟 {@link islandBox} 一起更新。没有浮岛时是 `null`，设置面板从中间出来。只在动画开始那一刻读。
   */
  readonly settingsOrigin: ScreenBox | null;
  /** 画布边上的小胶囊，新的在前；同一张卡只留最新的一个。 */
  readonly beacons: readonly EdgeBeacon[];
  /** 最近选中过的卡，最近的在前（找卡片按它排，需求 0191）。卡的 id 跨画布不重，所有画布记在一起。 */
  readonly recentCardIds: readonly CardId[];
  /** 找卡片的面板开着没有（⌘E，需求 0191）。 */
  readonly isCardFinderOpen: boolean;
  /** 小地图开着没有（需求 0191）：起始值是这台电脑上记着的（`canvas/minimap-prefs.ts`），没记过是开着。 */
  readonly isMinimapShown: boolean;
  /** 正在滑到新位置的卡（一键整理和撤销，需求 0194）：这一阵子它们的 transform 带过渡。 */
  readonly slidingCardIds: ReadonlySet<CardId>;
  // 写成函数属性而不是方法：组件用 useUi((state) => state.openMenu) 单独取出来调，方法签名会被当成要绑 this
  readonly openMenu: (menu: MenuRequest) => void;
  readonly closeMenu: () => void;
  readonly askToConfirm: (request: ConfirmRequest) => void;
  readonly closeConfirmation: () => void;
  readonly showToast: (text: string, tone?: Toast['tone']) => void;
  readonly showActionToast: (request: ActionToastRequest) => void;
  readonly dismissToast: (toastId: number) => void;
  readonly focusCard: (cardId: CardId | null) => void;
  readonly hintCanvas: (canvasId: CanvasId) => void;
  readonly clearCanvasHint: (canvasId: CanvasId) => void;
  readonly expectSettingsSearch: () => void;
  readonly forgetSettingsSearch: () => void;
  readonly startRenaming: (tabId: TabId) => void;
  readonly stopRenaming: () => void;
  readonly placeIsland: (placement: IslandPlacement) => void;
  readonly toggleIslandCollapsed: () => void;
  readonly reportIslandBoxes: (boxes: {
    readonly island: ScreenBox | null;
    readonly settingsOrigin: ScreenBox | null;
  }) => void;
  readonly addBeacon: (beacon: Omit<EdgeBeacon, 'shownAt'>) => void;
  /** 这张画布上还没画过的胶囊记下画出来的时刻，最多留多久从这一刻算。 */
  readonly markBeaconsShown: (canvasId: CanvasId, now: number) => void;
  readonly removeBeacon: (cardId: CardId) => void;
  readonly openCardFinder: () => void;
  readonly closeCardFinder: () => void;
  readonly toggleMinimap: () => void;
  /** 这几张卡接下来挪的那一下滑过去，{@link SLIDE_MS} 后停。 */
  readonly slideCards: (cardIds: readonly CardId[]) => void;
}

/** {@link createUiStore} 的起始值：这台电脑上记着的那些，由工作台读好交进来。 */
interface UiStoreSeed {
  readonly islandPlacement?: IslandPlacement | undefined;
  readonly isMinimapShown?: boolean | undefined;
}

const TOAST_MS = 2400;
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

type FindCardsSlice = Pick<
  UiState,
  | 'focusedCardId'
  | 'focusCard'
  | 'recentCardIds'
  | 'isCardFinderOpen'
  | 'openCardFinder'
  | 'closeCardFinder'
  | 'isMinimapShown'
  | 'toggleMinimap'
>;

/**
 * 选中哪张、找卡那几样（需求 0191）：选中一张就记进最近选过的（找卡片按它排）；找卡片面板开没开；小地图开没开
 * （起始值是这台电脑上记着的）。
 */
function findCardsActionsOf(
  set: (update: (state: UiState) => Partial<UiState> | UiState) => void,
  seed: UiStoreSeed,
): FindCardsSlice {
  return {
    focusedCardId: null,
    // 再选中最近那张（点同一张卡上的按钮、输入框）不换一个新数组：订阅最近用过的卡的地方不用跟着重画
    focusCard: (focusedCardId) =>
      set((state) => {
        const isAlreadyLatest = focusedCardId === null || state.recentCardIds[0] === focusedCardId;
        if (isAlreadyLatest) {
          return { focusedCardId };
        }
        const others = state.recentCardIds.filter((id) => id !== focusedCardId);
        return {
          focusedCardId,
          recentCardIds: [focusedCardId, ...others].slice(0, RECENT_CARD_LIMIT),
        };
      }),
    recentCardIds: [],
    isCardFinderOpen: false,
    openCardFinder: () => set(() => ({ isCardFinderOpen: true, menu: null })),
    closeCardFinder: () => set(() => ({ isCardFinderOpen: false })),
    isMinimapShown: seed.isMinimapShown ?? true,
    toggleMinimap: () => set((state) => ({ isMinimapShown: !state.isMinimapShown })),
  };
}

type SlideSlice = Pick<UiState, 'slidingCardIds' | 'slideCards'>;

/** 卡滑到新位置（一键整理和撤销，需求 0194）：记下哪几张在滑，{@link SLIDE_MS} 后清掉。 */
function slideActionsOf(
  set: (update: (state: UiState) => Partial<UiState> | UiState) => void,
): SlideSlice {
  // 上一次滑还没完又滑一次（连按整理、撤销）：从这一次起重新算，上一次的到点不能提前把这一次的清掉
  let stopSliding: ReturnType<typeof setTimeout> | undefined;
  return {
    slidingCardIds: new Set(),
    slideCards: (cardIds) => {
      clearTimeout(stopSliding);
      set(() => ({ slidingCardIds: new Set(cardIds) }));
      stopSliding = setTimeout(() => set(() => ({ slidingCardIds: new Set() })), SLIDE_MS);
    },
  };
}

/** 建一份界面临时状态；每个工作台一份，测试之间互不影响。`seed` 是这台电脑上记着的起始值。 */
export function createUiStore(seed: UiStoreSeed = {}): StoreApi<UiState> {
  let nextToastId = 0;
  return createStore<UiState>()((set) => {
    const dismiss = (toastId: number): void => {
      set((state) => ({ toasts: state.toasts.filter((each) => each.id !== toastId) }));
    };
    return {
      menu: null,
      confirmation: null,
      toasts: [],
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
      ...findCardsActionsOf(set, seed),
      ...slideActionsOf(set),
      hintedCanvasIds: new Set(),
      isSettingsSearchExpected: false,
      renamingTabId: null,
      startRenaming: (renamingTabId) => set({ renamingTabId, menu: null }),
      stopRenaming: () => set({ renamingTabId: null }),
      islandPlacement: seed.islandPlacement ?? DEFAULT_ISLAND_PLACEMENT,
      isIslandCollapsed: false,
      islandBox: null,
      settingsOrigin: null,
      reportIslandBoxes: ({ island, settingsOrigin }) => set({ islandBox: island, settingsOrigin }),
      placeIsland: (islandPlacement) => set({ islandPlacement }),
      toggleIslandCollapsed: () =>
        set((state) => ({ isIslandCollapsed: !state.isIslandCollapsed, menu: null })),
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
    };
  });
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
