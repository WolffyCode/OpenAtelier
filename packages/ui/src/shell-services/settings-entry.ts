import { pageContractOf, type PageFacade, type SafeModeApi } from '@openatelier/sdk';
import { useCallback, useSyncExternalStore } from 'react';
import { shellSettingsEntryRules } from '@openatelier/protocol';

/** 齿轮上的小点：有数字的是普通的点，出问题的是红点（需求 0235）；没有是 `null`。 */
export type SettingsEntryBadge = 'count' | 'alert' | null;

/**
 * 设置入口 `openatelier.shell/settings-entry`（需求 0263、0264）：角色契约，谁当设置谁提供。画布、浮岛、按键分发只经它找设置，
 * 不 import 设置的代码。
 */
export interface SettingsEntryApi {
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

/** 设置入口的契约。 */
export const settingsEntryContract = pageContractOf<SettingsEntryApi>(shellSettingsEntryRules);

const ONLINE = 'online';
const NOT_SUBSCRIBED = (): void => undefined;

function isOnline(entry: PageFacade<SettingsEntryApi>): boolean {
  return entry.status().state === ONLINE;
}

/**
 * 提供方在的时候订 `subscribeEntry`，不在的时候不订（门面这时一调就抛 `UNAVAILABLE`）；提供方来了、走了都重订一次再通知，
 * 渲染里读到的就跟着变（0264 审核 S1：设置变成插件以后提供方可能不在）。
 */
function subscribeWhileOnline(
  entry: PageFacade<SettingsEntryApi>,
  subscribeEntry: (listener: () => void) => () => void,
  listener: () => void,
): () => void {
  let stopEntry = NOT_SUBSCRIBED;
  const follow = (): void => {
    stopEntry();
    stopEntry = isOnline(entry) ? subscribeEntry(listener) : NOT_SUBSCRIBED;
  };
  follow();
  const stopStatus = entry.onStatus(() => {
    follow();
    listener();
  });
  return () => {
    stopStatus();
    stopEntry();
  };
}

/** 此刻设置面板开着没有：提供方不在时当没开，不抛（按键分发这类不在渲染里读的地方用）。 */
export function isSettingsOpenNow(entry: PageFacade<SettingsEntryApi>): boolean {
  return isOnline(entry) && entry.isOpen();
}

/**
 * 要经设置入口做的事：入口在就照 `act` 做；没人提供时开安全模式页（需求 0267、0283 复审）。设置起不来时插件的事只能在安全模式页里
 * 处理，所以不出提示、也不调设置入口的门面（门面这时一调就同步抛 `UNAVAILABLE`，会从点击处理里冒出去）。⌘,、菜单「设置…」、浮岛
 * 齿轮、画布和组件占位上的「去装插件」「安装」「看详情」都走这一个。
 */
export function withSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  act: (entry: PageFacade<SettingsEntryApi>) => void,
): void {
  if (isOnline(entry)) {
    act(entry);
    return;
  }
  safeMode.open('settings-missing');
}

/** 开关设置，设置入口不在时开安全模式页；`isFromKeyboard` 是用键盘开的（⌘,、菜单），光标放进搜索框。 */
export function toggleSettingsOrSafeMode(
  entry: PageFacade<SettingsEntryApi>,
  safeMode: SafeModeApi,
  options: { readonly isFromKeyboard: boolean },
): void {
  withSettingsOrSafeMode(entry, safeMode, (online) => online.toggle(options));
}

/**
 * 设置开着就关上；提供方不在、或者没开就什么都不做，不抛（0283 复审 R1）。切画布、新建画布、开更新面板这些「先回到画布」的操作用：
 * 设置起不来时画布照常。
 */
export function closeSettingsIfOpen(entry: PageFacade<SettingsEntryApi>): void {
  if (isSettingsOpenNow(entry)) {
    entry.close();
  }
}

/**
 * 订设置面板开没开：提供方不在时不订、不抛，来了、走了都重订一次再通知（不在渲染里读、要自己订的地方用，配 {@link isSettingsOpenNow}）。
 * 回取消的函数。
 */
export function subscribeSettingsOpen(
  entry: PageFacade<SettingsEntryApi>,
  listener: () => void,
): () => void {
  return subscribeWhileOnline(entry, (changed) => entry.subscribe(changed), listener);
}

/** 设置面板开着没有；提供方不在时当没开；变了就重画。 */
export function useIsSettingsOpen(entry: PageFacade<SettingsEntryApi>): boolean {
  const subscribe = useCallback(
    (listener: () => void) => subscribeSettingsOpen(entry, listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => isSettingsOpenNow(entry));
}

/** 齿轮上的小点；提供方不在时没有点；变了就重画。 */
export function useSettingsEntryBadge(entry: PageFacade<SettingsEntryApi>): SettingsEntryBadge {
  const subscribe = useCallback(
    (listener: () => void) =>
      subscribeWhileOnline(entry, (changed) => entry.subscribeBadge(changed), listener),
    [entry],
  );
  return useSyncExternalStore(subscribe, () => (isOnline(entry) ? entry.badge() : null));
}
