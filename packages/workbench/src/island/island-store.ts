import type { AvoidApi } from '@openatelier/sdk';
import { createContext, useContext } from 'react';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { OverlaysApi } from '@openatelier/ui';
import {
  DEFAULT_ISLAND_PLACEMENT,
  islandBandInsets,
  type IslandPlacement,
} from './island-geometry.ts';

// 浮岛的界面状态（需求 0263 从共用的界面状态里拆出来）：停在哪、收没收。别处要知道浮岛占了哪块、贴哪条边，
// 读内核的避让区（需求 0264），由这里登记过去，不来读这里。

/** 浮岛只在界面上的状态。 */
export interface IslandState {
  /**
   * 浮岛停在哪（需求 0195）：贴着哪条边、沿着边走到了哪。只在松手贴好时变，拖动中不变。
   */
  readonly placement: IslandPlacement;
  /** ⌘\ 把浮岛收成了一个圆点（需求 0195）。不存，重开都在。 */
  readonly isCollapsed: boolean;
  // 写成函数属性而不是方法：组件用 useIsland((state) => state.place) 单独取出来调，方法签名会被当成要绑 this
  readonly place: (placement: IslandPlacement) => void;
  /** 收成圆点、展开回来；开着的菜单一起关掉。 */
  readonly toggleCollapsed: () => void;
}

/** {@link createIslandStore} 的起始值：这台电脑上记着的，由工作台读好交进来。 */
interface IslandSeed {
  readonly placement?: IslandPlacement | undefined;
}

/**
 * 建一份浮岛的界面状态；每个工作台一份。贴哪条边、收没收一变就登记进内核的避让区，建的时候先登记一次，画布、提示第一帧
 * 就按浮岛停的地方让开。收起时经内核的弹层服务关菜单。
 */
export function createIslandStore(
  services: { readonly avoid: AvoidApi; readonly overlays: OverlaysApi },
  seed: IslandSeed = {},
): StoreApi<IslandState> {
  const { avoid, overlays } = services;
  const report = (placement: IslandPlacement, isCollapsed: boolean): void => {
    avoid.report({
      edge: placement.edge,
      isHidden: isCollapsed,
      insets: islandBandInsets(placement.edge, isCollapsed),
    });
  };
  const placement = seed.placement ?? DEFAULT_ISLAND_PLACEMENT;
  report(placement, false);
  return createStore<IslandState>()((set, get) => ({
    placement,
    isCollapsed: false,
    // 先登记、再改自己：浮岛订着自己的状态、一变就量框登记，那时内核那边的边和收没收已经是新的，不留对不上的一瞬
    place: (next) => {
      report(next, get().isCollapsed);
      set({ placement: next });
    },
    toggleCollapsed: () => {
      const isCollapsed = !get().isCollapsed;
      overlays.closeMenu();
      report(get().placement, isCollapsed);
      set({ isCollapsed });
    },
  }));
}

/** 工作台里浮岛的界面状态。 */
export const IslandStoreContext = createContext<StoreApi<IslandState> | null>(null);

/** 取浮岛界面状态的 store：事件处理里要读此刻的值、又不想因为它变了就重画时用。 */
export function useIslandStore(): StoreApi<IslandState> {
  const store = useContext(IslandStoreContext);
  if (store === null) {
    throw new Error('浮岛的界面状态只能在 Workbench 里面用');
  }
  return store;
}

/** 读浮岛界面状态里的一部分；它变了就重画。 */
export function useIsland<Selected>(select: (state: IslandState) => Selected): Selected {
  return useStore(useIslandStore(), select);
}
