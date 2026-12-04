import type { CardId, TabId } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

/** 开着的联动设置：卡片的「联动」按钮管整张卡的每个页签，页签右键的「联动设置…」只管那一个页签。 */
export type LinkPanel =
  | { readonly kind: 'card'; readonly cardId: CardId }
  | { readonly kind: 'tab'; readonly tabId: TabId };

/** 联动设置里的某一行：哪个页签的哪种场景。 */
export interface LinkRow {
  readonly tabId: TabId;
  readonly kind: string;
}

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

/** 闪一下的卡（在联动设置里点了「在画布上找到这张卡」）。 */
interface CardFlash {
  readonly cardId: CardId;
  readonly at: number;
}

/** 到达提示、找卡闪一下、刚打开的那条线加粗，都亮这么久。 */
const FLASH_MS = 1600;

/** 一张画布上联动相关的界面临时状态：面板、点选、悬停、按住 ⌥、到达提示。都不进模型、不持久化。 */
export interface LinkUiState {
  readonly panel: LinkPanel | null;
  /** 正在「选择已有」：在画布上点一张卡。 */
  readonly picking: LinkRow | null;
  /** 联动设置里鼠标停在哪一行：别的行的线变淡。 */
  readonly focusedRow: LinkRow | null;
  /** 鼠标停在哪张卡的「联动」按钮上。 */
  readonly hoveredCardId: CardId | null;
  /** 按住 ⌥：画整张画布上所有的联动。 */
  readonly isShowingAll: boolean;
  readonly arrival: Arrival | null;
  readonly flash: CardFlash | null;
  readonly openPanel: (panel: LinkPanel) => void;
  readonly closePanel: () => void;
  readonly startPicking: (row: LinkRow) => void;
  readonly stopPicking: () => void;
  readonly focusRow: (row: LinkRow | null) => void;
  readonly hoverCard: (cardId: CardId | null) => void;
  readonly showAll: (isShowingAll: boolean) => void;
  readonly arrive: (arrival: Arrival) => void;
  readonly flashCard: (cardId: CardId) => void;
  /** 到达提示、找卡闪一下亮够了就撤掉：连线层每帧调它，撤完了就不再每帧量。 */
  readonly expire: (now: number) => void;
}

/** 建一份联动的界面临时状态；每张画布一份，切画布时跟着换掉。 */
export function createLinkStore(): StoreApi<LinkUiState> {
  return createStore<LinkUiState>()((set) => ({
    panel: null,
    picking: null,
    focusedRow: null,
    hoveredCardId: null,
    isShowingAll: false,
    arrival: null,
    flash: null,
    openPanel: (panel) => set({ panel, picking: null, focusedRow: null }),
    closePanel: () => set({ panel: null, picking: null, focusedRow: null }),
    startPicking: (picking) => set({ picking }),
    stopPicking: () => set({ picking: null }),
    focusRow: (focusedRow) => set({ focusedRow }),
    hoverCard: (hoveredCardId) => set({ hoveredCardId }),
    showAll: (isShowingAll) => set({ isShowingAll }),
    arrive: (arrival) => set({ arrival }),
    flashCard: (cardId) => set({ flash: { cardId, at: performance.now() } }),
    expire: (now) =>
      set((state) => {
        const isArrivalOver = state.arrival !== null && now - state.arrival.at >= FLASH_MS;
        const isFlashOver = state.flash !== null && now - state.flash.at >= FLASH_MS;
        if (!isArrivalOver && !isFlashOver) {
          return state;
        }
        return {
          arrival: isArrivalOver ? null : state.arrival,
          flash: isFlashOver ? null : state.flash,
        };
      }),
  }));
}

/** 当前画布的联动界面状态。 */
export const LinkStoreContext = createContext<StoreApi<LinkUiState> | null>(null);

/** 读当前画布的联动界面状态里的一部分；它变了就重画。 */
export function useLinks<Selected>(select: (state: LinkUiState) => Selected): Selected {
  const store = useContext(LinkStoreContext);
  if (store === null) {
    throw new Error('useLinks 只能在画布里面用');
  }
  return useStore(store, select);
}
