import { createContext, useContext } from 'react';
import type { UiRole } from '@openatelier/sdk';
import { createStore, type StoreApi } from 'zustand/vanilla';

// 内核的安全模式页开着没有、为什么开（需求 0267）。只在界面上、不进模型、不持久化；「进画布」以后这个窗口整页重载不再先出，
// 那一笔由页面入口记在 sessionStorage 里（见 apps/web）。

/**
 * 为什么开安全模式页：`safe-start` 以安全模式启动、`requested` 用户自己要（菜单「插件恢复…」、提示里的「恢复插件…」）、
 * `settings-missing` ⌘, 时设置入口不在、`canvas-unavailable` 画布起不来也没得退。
 */
export type SafeModeReason = 'safe-start' | 'requested' | 'settings-missing' | 'canvas-unavailable';

// 盖满整个窗口的：画布还没进、或者进不去；别的浮在压暗的画布上
const COVERING_REASONS: ReadonlySet<SafeModeReason> = new Set(['safe-start', 'canvas-unavailable']);

/** 这个原因开的页是不是盖满整个窗口（不能「先回画布」）。 */
export function isCoveringReason(reason: SafeModeReason): boolean {
  return COVERING_REASONS.has(reason);
}

/** 本机 host 握手说的、安全模式页要的：是不是安全模式起的、版本组（`welcome.uiGroup`）。 */
export interface LocalHostNote {
  readonly isSafeMode: boolean;
  readonly uiGroup: {
    readonly plugins: readonly { readonly id: string; readonly role: UiRole }[];
    readonly requiredRoles: readonly UiRole[];
  } | null;
}

export interface SafeModeState {
  /** 开着时为什么开；关着是 `null`。 */
  readonly reason: SafeModeReason | null;
  /** 本机 host 是以安全模式起的：重新启动的按钮写「正常重新启动」。 */
  readonly isSafeModeHost: boolean;
  /** 本机 host 版本组里担着角色的插件（画布、侧边栏、设置）：插件表里它们归「系统 · 界面框架」那段。 */
  readonly rolePluginIds: ReadonlySet<string>;
  /** 必需的角色里没人担的（版本组的 `requiredRoles` 减去担着的）：页上蓝底一块。 */
  readonly missingRoles: readonly UiRole[];
  // 写成函数属性：页面入口、按键分发单独取出来调
  /** 开这一页。已经盖满开着的，不会被浮着的原因换掉（画布起不来最要紧）。 */
  readonly open: (reason: SafeModeReason) => void;
  readonly close: () => void;
  readonly noteLocalHost: (localHost: LocalHostNote) => void;
}

export function createSafeModeStore(): StoreApi<SafeModeState> {
  return createStore<SafeModeState>((set, get) => ({
    reason: null,
    isSafeModeHost: false,
    rolePluginIds: new Set(),
    missingRoles: [],
    open: (reason) => {
      const current = get().reason;
      const isKeepingCurrent =
        current === 'canvas-unavailable' ||
        (current !== null && isCoveringReason(current) && !isCoveringReason(reason));
      if (!isKeepingCurrent) {
        set({ reason });
      }
    },
    close: () => set({ reason: null }),
    noteLocalHost: ({ isSafeMode, uiGroup }) => {
      const members = uiGroup?.plugins ?? [];
      const filled = new Set(members.map(({ role }) => role));
      set({
        isSafeModeHost: isSafeMode,
        rolePluginIds: new Set(members.map(({ id }) => id)),
        missingRoles: (uiGroup?.requiredRoles ?? []).filter((role) => !filled.has(role)),
      });
    },
  }));
}

export const SafeModeStoreContext = createContext<StoreApi<SafeModeState> | null>(null);

/** 工作台的安全模式页状态。 */
export function useSafeModeStore(): StoreApi<SafeModeState> {
  const store = useContext(SafeModeStoreContext);
  if (store === null) {
    throw new Error('安全模式页的状态只能在 WorkbenchProviders 里面用');
  }
  return store;
}
