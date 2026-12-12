import type { CanvasId, CardId, TabId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 画布的界面状态（需求 0263 从共用的界面状态里拆出来）：只在界面上，不进模型、不持久化。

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

/** 画布只在界面上的临时状态：焦点卡、提示点、原地改名、边缘胶囊、找卡片、小地图、滑动中的卡。 */
export interface CanvasUiState {
  readonly focusedCardId: CardId | null;
  /** 不在前台、但按规则打开了东西的画布：浮岛的画布按钮和画布列表里它那一行上有个提示点，切过去就消失。 */
  readonly hintedCanvasIds: ReadonlySet<CanvasId>;
  /** 正在原地改名的页签（需求 0151）：页签条上它的名字换成输入框；没有在改的是 `null`。 */
  readonly renamingTabId: TabId | null;
  /** 画布边上的小胶囊，新的在前；同一张卡只留最新的一个。 */
  readonly beacons: readonly EdgeBeacon[];
  /** 最近选中过的卡，最近的在前（找卡片按它排，需求 0191）。卡的 id 跨画布不重，所有画布记在一起。 */
  readonly recentCardIds: readonly CardId[];
  /** 找卡片的面板开着没有（⌘E，需求 0191）。 */
  readonly isCardFinderOpen: boolean;
  /** 小地图开着没有（需求 0191）：起始值是这台电脑上记着的（`minimap-prefs.ts`），没记过是开着。 */
  readonly isMinimapShown: boolean;
  /** 正在滑到新位置的卡（一键整理和撤销，需求 0194）：这一阵子它们的 transform 带过渡。 */
  readonly slidingCardIds: ReadonlySet<CardId>;
  // 写成函数属性而不是方法：组件用 useCanvasUi((state) => state.focusCard) 单独取出来调，方法签名会被当成要绑 this
  readonly focusCard: (cardId: CardId | null) => void;
  readonly hintCanvas: (canvasId: CanvasId) => void;
  readonly clearCanvasHint: (canvasId: CanvasId) => void;
  readonly startRenaming: (tabId: TabId) => void;
  readonly stopRenaming: () => void;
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

/** {@link createCanvasUiStore} 的起始值：这台电脑上记着的那些，由工作台读好交进来。 */
interface CanvasUiSeed {
  readonly isMinimapShown?: boolean | undefined;
}

/** 卡滑到新位置要多久（设计第 3.6 节：0.42 秒）：卡的过渡时长也用它。 */
export const SLIDE_MS = 420;
// 最近选中过的卡记这么多张，够找卡片排前面那一截
const RECENT_CARD_LIMIT = 50;

type BeaconSlice = Pick<
  CanvasUiState,
  'beacons' | 'addBeacon' | 'markBeaconsShown' | 'removeBeacon'
>;

/** 边缘胶囊那几样（需求 0190）：记一个、记下画出来的时刻、撤掉。 */
function beaconActionsOf(
  set: (update: (state: CanvasUiState) => Partial<CanvasUiState> | CanvasUiState) => void,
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
  CanvasUiState,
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
  set: (update: (state: CanvasUiState) => Partial<CanvasUiState> | CanvasUiState) => void,
  seed: CanvasUiSeed,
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
    openCardFinder: () => set(() => ({ isCardFinderOpen: true })),
    closeCardFinder: () => set(() => ({ isCardFinderOpen: false })),
    isMinimapShown: seed.isMinimapShown ?? true,
    toggleMinimap: () => set((state) => ({ isMinimapShown: !state.isMinimapShown })),
  };
}

type SlideSlice = Pick<CanvasUiState, 'slidingCardIds' | 'slideCards'>;

/** 卡滑到新位置（一键整理和撤销，需求 0194）：记下哪几张在滑，{@link SLIDE_MS} 后清掉。 */
function slideActionsOf(
  set: (update: (state: CanvasUiState) => Partial<CanvasUiState> | CanvasUiState) => void,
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

/** 建一份画布的界面状态；每个工作台一份，测试之间互不影响。`seed` 是这台电脑上记着的起始值。 */
export function createCanvasUiStore(seed: CanvasUiSeed = {}): StoreApi<CanvasUiState> {
  return createStore<CanvasUiState>()((set) => ({
    ...findCardsActionsOf(set, seed),
    ...slideActionsOf(set),
    ...beaconActionsOf(set),
    hintedCanvasIds: new Set(),
    renamingTabId: null,
    startRenaming: (renamingTabId) => set({ renamingTabId }),
    stopRenaming: () => set({ renamingTabId: null }),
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

/** 工作台里画布的界面状态。 */
export const CanvasUiStoreContext = createContext<StoreApi<CanvasUiState> | null>(null);

/** 取画布界面状态的 store：事件处理里要读此刻的值、又不想因为它变了就重画时用。 */
export function useCanvasUiStore(): StoreApi<CanvasUiState> {
  const store = useContext(CanvasUiStoreContext);
  if (store === null) {
    throw new Error('画布的界面状态只能在 Workbench 里面用');
  }
  return store;
}

/** 读画布界面状态里的一部分；它变了就重画。 */
export function useCanvasUi<Selected>(select: (state: CanvasUiState) => Selected): Selected {
  return useStore(useCanvasUiStore(), select);
}
