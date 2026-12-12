import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

// 内核认的「设置入口」（需求 0263）：打开、关上设置，看它开没开、齿轮上有没有小点，从别处开到插件详情。画布、浮岛、
// 按键分发只经它找设置，不 import 设置的代码；设置那边实现它，由工作台交进来。以后就是角色契约 settings-entry。

/** 齿轮上的小点：有数字的是普通的点，出问题的是红点（需求 0235）；没有是 `null`。 */
export type SettingsEntryBadge = 'count' | 'alert' | null;

/** 设置入口。 */
export interface SettingsEntry {
  /** 设置面板此刻开着没有。 */
  isOpen(): boolean;
  /** 开没开变了时通知。 */
  subscribe(listener: () => void): () => void;
  /** 开着就关、关着就开；`isFromKeyboard` 是用键盘开的，光标放进搜索框（需求 0048）。 */
  toggle(options?: { readonly isFromKeyboard?: boolean }): void;
  close(): void;
  badge(): SettingsEntryBadge;
  subscribeBadge(listener: () => void): () => void;
  /** 打开到「插件」那一页（画布上「去装插件」，需求 0260）。 */
  openPlugins(): Promise<void>;
  /** 打开到这个插件的详情（画布上占位的「看详情」，需求 0260）。 */
  openPluginDetail(pluginId: string): Promise<void>;
  /**
   * 从别处装这个插件（画布上「需要插件」的「安装」，需求 0260）：发「装」，再打开到它的详情和装的那一步。
   * @throws {@link RemoteError}：没有插件市场、还没连上本机的后台（`UNAVAILABLE`）；host 回的错
   */
  installPlugin(pluginId: string): Promise<void>;
}

/** 工作台的设置入口。 */
export const SettingsEntryContext = createContext<SettingsEntry | null>(null);

/** 取设置入口。 */
export function useSettingsEntry(): SettingsEntry {
  const entry = useContext(SettingsEntryContext);
  if (entry === null) {
    throw new Error('设置入口只能在 Workbench 里面用');
  }
  return entry;
}

/** 设置面板开着没有；变了就重画。 */
export function useIsSettingsOpen(): boolean {
  const entry = useSettingsEntry();
  const subscribe = useCallback((listener: () => void) => entry.subscribe(listener), [entry]);
  return useSyncExternalStore(subscribe, () => entry.isOpen());
}

/** 齿轮上的小点；变了就重画。 */
export function useSettingsEntryBadge(): SettingsEntryBadge {
  const entry = useSettingsEntry();
  const subscribe = useCallback((listener: () => void) => entry.subscribeBadge(listener), [entry]);
  return useSyncExternalStore(subscribe, () => entry.badge());
}
