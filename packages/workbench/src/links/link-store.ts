import type { JumpFeature } from '@openatelier/client-core';
import type { CardId, TabId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 开着的联动面板：卡片的「联动」按钮管整张卡的每个页签，页签右键的「联动设置…」只管那一个页签。 */
export type LinkPanel =
  | { readonly kind: 'card'; readonly cardId: CardId }
  | { readonly kind: 'tab'; readonly tabId: TabId };

/** 按规则打开之后的到达提示：哪张卡、哪个页签、是不是切过去的；`at` 是 `performance.now()` 的时刻。 */
export interface Arrival {
  readonly sourceTabId: TabId;
  /** 打开的是哪种场景：刚打开的那条线用它的颜色和名字。 */
  readonly kind: string;
  readonly cardId: CardId;
  readonly tabId: TabId;
  readonly status: 'opened' | 'focused';
  readonly isNewCard: boolean;
  readonly at: number;
}

/** 闪一下的卡（在联动面板里点了「在画布上找到这张卡」）。 */
interface CardFlash {
  readonly cardId: CardId;
  readonly at: number;
}

/**
 * 不是用户亲手开的（agent 在后台开的）新卡不在眼前时，画布边上朝它的方向出的小胶囊（需求 0190）：点它飞过去。
 * `at` 是 `performance.now()` 的时刻。
 */
export interface EdgeBeacon {
  readonly cardId: CardId;
  readonly tabId: TabId;
  readonly at: number;
}

/** 刚改过的那一项：面板里亮一下。 */
interface RowFlash extends JumpFeature {
  readonly at: number;
}

/** 到达提示、找卡闪一下、刚打开的那条线加粗，都亮这么久。 */
const FLASH_MS = 1600;
/** 面板里刚改过的那一项亮这么久。 */
const JUST_SET_MS = 1200;

/** 一张画布上联动相关的界面临时状态：面板、点选、悬停、按住 ⌥、到达提示。都不进模型、不持久化。 */
export interface LinkUiState {
  readonly panel: LinkPanel | null;
  /** 整张卡的面板里展开了哪些页签；`null` 是还没点过，按默认（当前页签）展开。 */
  readonly expandedTabIds: ReadonlySet<TabId> | null;
  /** 刚选了「新增后跟别的一起固定」、还一个都没勾：规则不变，只是先亮出多选清单。 */
  readonly pendingTogether: JumpFeature | null;
  readonly justSet: RowFlash | null;
  /** 正在「选择已有」：在画布上点一张卡。 */
  readonly picking: JumpFeature | null;
  /** 点选时鼠标停在哪张卡上：从发起的卡画一条虚线过去。 */
  readonly pickHoverCardId: CardId | null;
  /** 点选时点到了卡以外的地方，提示条晃一下；每晃一次加一。 */
  readonly pickNudges: number;
  /** 联动面板里鼠标停在哪一项：别的线变淡。 */
  readonly focusedRow: JumpFeature | null;
  /** 联动面板里鼠标停在哪个页签那一段：卡上那个页签亮浅底。 */
  readonly hoveredSectionTabId: TabId | null;
  /** 鼠标停在哪张卡的「联动」按钮上。 */
  readonly hoveredCardId: CardId | null;
  /** 按住 ⌥：画整张画布上所有的联动。 */
  readonly isShowingAll: boolean;
  readonly arrival: Arrival | null;
  readonly flash: CardFlash | null;
  /** 画布边上的小胶囊，新的在前；同一张卡只留最新的一个。 */
  readonly beacons: readonly EdgeBeacon[];
  readonly openPanel: (panel: LinkPanel) => void;
  readonly closePanel: () => void;
  /** 展开或收起一段；`shown` 是现在展开着的那些（还没点过时是默认展开的）。 */
  readonly toggleSection: (tabId: TabId, shown: ReadonlySet<TabId>) => void;
  readonly holdTogether: (row: JumpFeature | null) => void;
  readonly markJustSet: (row: JumpFeature) => void;
  readonly startPicking: (row: JumpFeature) => void;
  readonly stopPicking: () => void;
  readonly hoverPickCard: (cardId: CardId | null) => void;
  readonly nudgePicking: () => void;
  readonly focusRow: (row: JumpFeature | null) => void;
  readonly hoverSection: (tabId: TabId | null) => void;
  readonly hoverCard: (cardId: CardId | null) => void;
  readonly showAll: (isShowingAll: boolean) => void;
  readonly arrive: (arrival: Arrival) => void;
  readonly flashCard: (cardId: CardId) => void;
  readonly addBeacon: (beacon: EdgeBeacon) => void;
  readonly removeBeacon: (cardId: CardId) => void;
  /** 到达提示、找卡闪一下、刚改的那一项亮够了就撤掉：连线层每帧调它，撤完了就不再每帧量。 */
  readonly expire: (now: number) => void;
}

const PANEL_CLOSED = {
  panel: null,
  expandedTabIds: null,
  pendingTogether: null,
  justSet: null,
  picking: null,
  pickHoverCardId: null,
  focusedRow: null,
  hoveredSectionTabId: null,
} as const;

function toggled(shown: ReadonlySet<TabId>, tabId: TabId): ReadonlySet<TabId> {
  const next = new Set(shown);
  if (!next.delete(tabId)) {
    next.add(tabId);
  }
  return next;
}

function expired(state: LinkUiState, now: number): Partial<LinkUiState> | LinkUiState {
  const isArrivalOver = state.arrival !== null && now - state.arrival.at >= FLASH_MS;
  const isFlashOver = state.flash !== null && now - state.flash.at >= FLASH_MS;
  const isJustSetOver = state.justSet !== null && now - state.justSet.at >= JUST_SET_MS;
  if (!isArrivalOver && !isFlashOver && !isJustSetOver) {
    return state;
  }
  return {
    arrival: isArrivalOver ? null : state.arrival,
    flash: isFlashOver ? null : state.flash,
    justSet: isJustSetOver ? null : state.justSet,
  };
}

/** 建一份联动的界面临时状态；每张画布一份，切画布时跟着换掉。 */
export function createLinkStore(): StoreApi<LinkUiState> {
  return createStore<LinkUiState>()((set) => ({
    ...PANEL_CLOSED,
    pickNudges: 0,
    hoveredCardId: null,
    isShowingAll: false,
    arrival: null,
    flash: null,
    beacons: [],
    addBeacon: (beacon) =>
      set((state) => ({
        beacons: [beacon, ...state.beacons.filter((each) => each.cardId !== beacon.cardId)],
      })),
    removeBeacon: (cardId) =>
      set((state) => ({ beacons: state.beacons.filter((each) => each.cardId !== cardId) })),
    openPanel: (panel) => set({ ...PANEL_CLOSED, panel }),
    closePanel: () => set(PANEL_CLOSED),
    toggleSection: (tabId, shown) => set({ expandedTabIds: toggled(shown, tabId) }),
    holdTogether: (pendingTogether) => set({ pendingTogether }),
    markJustSet: (row) => set({ justSet: { ...row, at: performance.now() } }),
    startPicking: (picking) =>
      set({ picking, pickHoverCardId: null, pendingTogether: null, focusedRow: null }),
    stopPicking: () => set({ picking: null, pickHoverCardId: null }),
    hoverPickCard: (pickHoverCardId) => set({ pickHoverCardId }),
    nudgePicking: () => set((state) => ({ pickNudges: state.pickNudges + 1 })),
    focusRow: (focusedRow) => set({ focusedRow }),
    hoverSection: (hoveredSectionTabId) => set({ hoveredSectionTabId }),
    hoverCard: (hoveredCardId) => set({ hoveredCardId }),
    showAll: (isShowingAll) => set({ isShowingAll }),
    arrive: (arrival) => set({ arrival }),
    flashCard: (cardId) => set({ flash: { cardId, at: performance.now() } }),
    expire: (now) => set((state) => expired(state, now)),
  }));
}

/** 当前画布的联动界面状态。 */
export const LinkStoreContext = createContext<StoreApi<LinkUiState> | null>(null);

/** 当前画布的联动界面状态本身：事件处理里按下的那一刻再读，不跟着重画。 */
export function useLinkStore(): StoreApi<LinkUiState> {
  const store = useContext(LinkStoreContext);
  if (store === null) {
    throw new Error('联动界面状态只能在画布里面用');
  }
  return store;
}

/** 读当前画布的联动界面状态里的一部分；它变了就重画。 */
export function useLinks<Selected>(select: (state: LinkUiState) => Selected): Selected {
  return useStore(useLinkStore(), select);
}
